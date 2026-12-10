import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  ExternalFailure,
  RuleViolation,
  SecretBox,
  SystemActor,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomRepository } from '../room/room.repository';
import type { RoomRow } from '../workshop.tables';
import { PenpotGateway, type PenpotPerson } from './penpot.gateway';
import { PenpotQuery } from './penpot.query';
import { PenpotSettingRepository } from './penpot.repository';
import { PenpotPlan, type PenpotWant } from './penpot-plan.policy';

// Penpot 맞추기 (docs/작업장.md 13.7 · 20장): 디자인 작업의 팀을 만들고 Moda 에이전트를 editor로 둔다 (Penpot 호출은 트랜잭션 밖).
// 사람은 관리자가 Penpot 사람 칸(PenpotPeopleService)에서 다루고, 여기서는 아무도 빼지 않는다. 두 번 불려도 같다
@Injectable()
export class PenpotSyncService extends BaseService {
  /** 같은 작업의 팀 만들기를 한 번만 (한 프로세스 안) */
  private readonly creating = new Map<string, Promise<[string, string]>>();

  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly penpot: PenpotGateway,
    private readonly query: PenpotQuery,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /** Penpot 맞추기 (POST, GET 정리 G4): 팀이 없으면 만들고 Moda 자리를 맞춘다. 끝나면 GET api/rooms/:id/penpot(PenpotQuery.openUrl)이 열린다 */
  async prepare(actor: Actor, roomId: string): Promise<void> {
    if (actor.kind === 'agent') throw new RuleViolation('사람만 열어요').because('room_role');
    const seat = await this.rooms.seat(actor, roomId, true);
    if (seat.room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 열어요').because('room_kind');
    const spaceId = seat.room.space_id;
    const token = await this.tokenOf(spaceId);
    if (!this.penpot.origin || !token)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    await this.team(seat.room, token);
    const errors = await this.sync(new SystemActor(), spaceId, roomId);
    if (errors.length > 0) throw new ExternalFailure(`Penpot 맞추기에 실패했어요: ${errors[0]}`);
  }

  /**
   * 디자인 작업의 Penpot 팀을 갖춘다 (2026-12-10): 팀이 없으면 만들어 잇고 Moda 자리를 맞춘다.
   * Moda가 연 작업은 관리자가 "Penpot 열기"를 누르기 전에도 에이전트가 그리므로, 작업이 열릴 때 · 파일을 만들 때 부른다.
   * 연결이 꺼져 있으면 null. Moda 자리를 못 맞추면 그 실패 문구와 함께 던진다
   */
  async ensureTeam(spaceId: string, roomId: string): Promise<[string, string] | null> {
    const actor = new SystemActor();
    const room = await this.query.designRoom(actor, spaceId, roomId);
    const token = room && this.penpot.origin ? await this.tokenOf(spaceId) : null;
    if (!room || room.state !== 'active' || !token) return null;
    const ids = await this.team(room, token);
    const errors = await this.sync(actor, spaceId, roomId);
    if (errors.length > 0) throw new ExternalFailure(`Penpot 맞추기에 실패했어요: ${errors[0]}`);
    return ids;
  }

  /** 작업 하나의 Moda 자리를 맞춘다. 팀이 없거나 연결이 꺼져 있으면 아무것도 하지 않는다. 실패 문구들을 돌려준다 */
  async sync(actor: Actor, spaceId: string, roomId: string): Promise<string[]> {
    const room = await this.query.teamOf(actor, spaceId, roomId);
    const [token, modaToken] =
      room && this.penpot.origin ? await this.tokensOf(spaceId) : [null, null];
    const moda = room ? PenpotPlan.moda(room) : null;
    if (!room?.penpot_team_id || !token || !modaToken || !moda) return [];
    try {
      const people = await this.penpot.people(token, room.penpot_team_id);
      await this.moda(token, modaToken, room.penpot_team_id, people, moda);
      return [];
    } catch (e) {
      return [`Moda 에이전트: ${PenpotSyncService.text(e)}`];
    }
  }

  /** Moda 에이전트 (W3f-0): 멤버면 역할만, 아니면 관리자 토큰으로 초대하고 Moda의 토큰으로 바로 받는다 */
  private async moda(
    token: string,
    modaToken: string,
    teamId: string,
    people: readonly PenpotPerson[],
    want: PenpotWant,
  ): Promise<void> {
    const found = PenpotPlan.found(people, want);
    if (found && found.role !== want.role && found.role !== 'owner')
      await this.penpot.setRole(token, teamId, found, want.role);
    if (found?.profileId) return;
    const invite = found
      ? await this.penpot.inviteToken(token, teamId, want.email)
      : await this.penpot.invite(token, teamId, want.email, want.role);
    await this.penpot.acceptInvite(modaToken, invite);
  }

  /** 작업의 Penpot 팀 · 프로젝트. 없으면 만들어 잇는다 (같은 작업은 한 번만) */
  private team(room: Readonly<RoomRow>, token: string): Promise<[string, string]> {
    if (room.penpot_team_id && room.penpot_project_id)
      return Promise.resolve([room.penpot_team_id, room.penpot_project_id]);
    const pending = this.creating.get(room.id);
    if (pending) return pending;
    const made = this.penpot
      .createTeam(token, room.name)
      .then((ids) => this.transaction((tx) => new RoomRepository(tx).linkPenpot(room.id, ids)))
      .finally(() => this.creating.delete(room.id));
    this.creating.set(room.id, made);
    return made;
  }

  /** [관리자 토큰, Moda 토큰] (없으면 null) */
  private tokensOf(spaceId: string): Promise<[string | null, string | null]> {
    return this.transaction(async (tx) => {
      const setting = await new PenpotSettingRepository(tx).ofSpace(spaceId);
      return [setting?.token(this.box) ?? null, setting?.modaToken(this.box) ?? null];
    });
  }

  private tokenOf(spaceId: string): Promise<string | null> {
    return this.transaction(
      async (tx) =>
        (await new PenpotSettingRepository(tx).ofSpace(spaceId))?.token(this.box) ?? null,
    );
  }

  private static text(e: unknown): string {
    return (e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
}
