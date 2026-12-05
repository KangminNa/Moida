import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  ExternalFailure,
  RuleViolation,
  type SealedSecret,
  SecretBox,
  SystemActor,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomRepository } from '../room/room.repository';
import type { PenpotMemberRole, RoomRow } from '../workshop.tables';
import { PenpotGateway, type PenpotPerson } from './penpot.gateway';
import { PenpotQuery } from './penpot.query';
import { PenpotMemberRepository, PenpotSettingRepository } from './penpot.repository';
import { PenpotMember } from './penpot-member';
import { PenpotPlan, type PenpotWant } from './penpot-plan.policy';

/** 회원 한 사람을 맞춘 결과: [역할, 들어왔는지, 새 초대 토큰(없으면 그대로)] 또는 실패 문구 */
type Outcome = readonly [PenpotMemberRole, boolean, SealedSecret | undefined] | string;

// Penpot 맞추기 (docs/작업장.md 13.7): Moida의 참여를 Penpot 팀에 반영한다. 읽기 → Penpot 호출(트랜잭션 밖) → 결과 쓰기.
// 두 번 불려도 같다: 늘 Penpot의 지금 멤버 · 초대와 견준다. 실패는 회원마다 penpot_members.error에 남기고 돌려준다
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

  /** Penpot로 열기: 팀이 없으면 만들고 맞춘 뒤 갈 주소. 관리자는 프로젝트, 회원은 들어왔으면 프로젝트 · 아니면 초대 받기 */
  async open(actor: Actor, roomId: string): Promise<string> {
    if (actor.kind === 'agent') throw new RuleViolation('사람만 열어요').because('room_role');
    const seat = await this.rooms.seat(actor, roomId, true);
    if (seat.room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 열어요').because('room_kind');
    const spaceId = seat.room.space_id;
    const token = await this.tokenOf(spaceId);
    if (!this.penpot.origin || !token)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    const [teamId, projectId] = await this.team(seat.room, token);
    const errors = await this.sync(new SystemActor(), spaceId, roomId);
    const memberId = seat.member;
    if (memberId === null) return this.penpot.projectUrl(teamId, projectId);
    const row = await this.transaction(async (tx) =>
      (await new PenpotMemberRepository(tx).ofRoom(roomId)).find((m) => m.memberId === memberId),
    );
    if (row?.joined) return this.penpot.projectUrl(teamId, projectId);
    const invite = row?.inviteToken(this.box);
    if (!invite)
      throw new ExternalFailure(
        `Penpot 초대를 만들지 못했어요: ${row?.error ?? errors[0] ?? '까닭 모름'}`,
      );
    return this.penpot.acceptUrl(invite);
  }

  /** 작업 하나를 맞춘다. 팀이 없거나 연결이 꺼져 있으면 아무것도 하지 않는다. 실패 문구들을 돌려준다 */
  async sync(actor: Actor, spaceId: string, roomId: string): Promise<string[]> {
    const plan = await this.query.plan(actor, spaceId, roomId);
    const [token, modaToken] =
      plan && this.penpot.origin ? await this.tokensOf(spaceId) : [null, null];
    if (!plan || !token) return [];
    const moda = modaToken ? PenpotPlan.moda(plan.room) : null;
    const teamId = plan.room.penpot_team_id ?? '';
    const known = await this.transaction(async (tx) =>
      new PenpotMemberRepository(tx).ofRoom(roomId),
    );
    const invited = new Set(known.filter((m) => m.inviteToken(this.box)).map((m) => m.memberId));
    const outcomes = new Map<string, Outcome>();
    const errors: string[] = [];
    try {
      const people = await this.penpot.people(token, teamId);
      for (const extra of PenpotPlan.extra(people, plan.wanted, moda))
        await this.penpot.remove(token, teamId, extra).catch((e: unknown) => {
          errors.push(PenpotSyncService.text(e));
        });
      for (const want of plan.wanted)
        outcomes.set(
          want.memberId,
          await this.one(token, teamId, people, want, invited.has(want.memberId)).catch(
            (e: unknown) => PenpotSyncService.text(e),
          ),
        );
      if (moda && modaToken)
        await this.moda(token, modaToken, teamId, people, moda).catch((e: unknown) => {
          errors.push(`Moda 에이전트: ${PenpotSyncService.text(e)}`);
        });
    } catch (e) {
      for (const want of plan.wanted) outcomes.set(want.memberId, PenpotSyncService.text(e));
    }
    await this.record(spaceId, roomId, plan.wanted, outcomes);
    for (const outcome of outcomes.values()) if (typeof outcome === 'string') errors.push(outcome);
    return errors;
  }

  /** 회원 한 사람: 멤버면 역할만, 살아 있는 초대면 역할 · 토큰, 없으면 초대 */
  private async one(
    token: string,
    teamId: string,
    people: readonly PenpotPerson[],
    want: PenpotWant,
    hasInvite: boolean,
  ): Promise<Outcome> {
    const found = PenpotPlan.found(people, want);
    if (found && found.role !== want.role && found.role !== 'owner')
      await this.penpot.setRole(token, teamId, found, want.role);
    if (found?.profileId) return [want.role, true, undefined];
    if (found && hasInvite) return [want.role, false, undefined];
    const invite = found
      ? await this.penpot.inviteToken(token, teamId, want.email)
      : await this.penpot.invite(token, teamId, want.email, want.role);
    return [want.role, false, this.box.seal(invite)];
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

  /** 결과를 적는다: 있어야 할 회원은 줄을 만들거나 고치고, 나머지 줄은 지운다 */
  private record(
    spaceId: string,
    roomId: string,
    wanted: readonly PenpotWant[],
    outcomes: ReadonlyMap<string, Outcome>,
  ): Promise<void> {
    return this.transaction(async (tx) => {
      const repo = new PenpotMemberRepository(tx);
      const rows = await repo.ofRoom(roomId);
      const now = new Date();
      for (const want of wanted) {
        const row =
          rows.find((r) => r.memberId === want.memberId) ??
          PenpotMember.open(spaceId, roomId, want.memberId, now);
        const outcome = outcomes.get(want.memberId);
        if (outcome === undefined) continue;
        if (typeof outcome === 'string') row.failed(outcome, now);
        else row.synced(outcome[0], outcome[1], outcome[2], now);
        await repo.save(row);
      }
      const keep = new Set(wanted.map((w) => w.memberId));
      await repo.remove(rows.filter((r) => !keep.has(r.memberId)).map((r) => r.id));
    });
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
