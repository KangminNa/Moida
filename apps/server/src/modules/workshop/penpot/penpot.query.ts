import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseQuery,
  Conflict,
  Database,
  NotFound,
  RuleViolation,
  SecretBox,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { penpotSettings } from '../workshop.schema';
import type { RoomRow } from '../workshop.tables';
import { PenpotGateway } from './penpot.gateway';
import { PenpotPeopleView, PenpotSettingsView } from './penpot.view';
import { PenpotSetting } from './penpot-setting';

// Penpot 읽기 (docs/작업장.md 13.7): 설정 화면(관리자), 열기 주소, 맞출 작업 (관리자 · 서버 자신)
@Injectable()
export class PenpotQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly penpot: PenpotGateway,
    private readonly box: SecretBox,
    private readonly roomQuery: RoomQuery,
  ) {
    super(db);
  }

  /**
   * Penpot로 열기의 갈 주소 (GET, 읽기만: GET 정리 G4, 2026-12-06): 그 작업의 Penpot 프로젝트.
   * 팀이 아직 없으면 409 penpot_not_ready: 화면이 POST …/penpot/sync로 맞춘 뒤 다시 연다. 주소는 302로만 나간다
   */
  async openUrl(actor: Actor, roomId: string): Promise<string> {
    if (actor.kind === 'agent') throw new RuleViolation('사람만 열어요').because('room_role');
    const seat = await this.roomQuery.seat(actor, roomId, true);
    if (seat.room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 열어요').because('room_kind');
    const setting = await this.row(penpotSettings, { space_id: seat.room.space_id });
    if (!this.penpot.origin || !setting?.token_ciphertext)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    const { penpot_team_id: teamId, penpot_project_id: projectId } = seat.room;
    if (!teamId || !projectId)
      throw new Conflict('Penpot을 아직 맞추지 않았어요').because('penpot_not_ready');
    return this.penpot.projectUrl(teamId, projectId);
  }

  /**
   * 디자인 작업의 Penpot 프로젝트와 부를 토큰 (W2d 가져오기). 자리는 부르는 쪽이 이미 확인했다.
   * 토큰을 푸는 읽기라 엔티티를 거친다 (객체설계 4장의 예외, task ExternalTool.jobView와 같음). View에 싣지 않는다
   */
  async access(
    actor: Actor,
    room: Readonly<Pick<RoomRow, 'space_id' | 'kind' | 'penpot_project_id'>>,
  ): Promise<{ token: string; projectId: string }> {
    if (RoomSeat.spaceOf(actor) !== room.space_id) throw new NotFound('없는 작업이에요');
    if (room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 가져와요').because('room_kind');
    const row = await this.row(penpotSettings, { space_id: room.space_id });
    const token = row ? PenpotSetting.restore(row).token(this.box) : null;
    if (!this.penpot.origin || !token)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    if (!room.penpot_project_id) throw new NotFound('Penpot에서 연 적 없는 작업이에요');
    return { token, projectId: room.penpot_project_id };
  }

  /**
   * Moda 에이전트의 접근 토큰 · MCP 키와 관리자 토큰 (W3f-1 디자인 도구). 토큰을 푸는 읽기라 엔티티를 거친다 (access와 같음).
   * 연결되지 않았으면 422 moda_off, 관리자 토큰이 없으면 penpot_off
   */
  async moda(
    actor: Actor,
    spaceId: string,
  ): Promise<{ owner: string; token: string; mcpKey: string }> {
    if (RoomSeat.spaceOf(actor) !== spaceId) throw new NotFound('없는 작업이에요');
    const row = await this.row(penpotSettings, { space_id: spaceId });
    const setting = row ? PenpotSetting.restore(row) : null;
    const owner = setting?.token(this.box);
    if (!this.penpot.origin || !owner)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    const token = setting?.modaToken(this.box);
    const mcpKey = setting?.modaMcp(this.box);
    if (!token || !mcpKey)
      throw new RuleViolation('Moda 에이전트가 Penpot에 연결되지 않았어요 (설정 › Penpot)').because(
        'moda_off',
      );
    return { owner, token, mcpKey };
  }

  /** 설정 화면: 주소 · 토큰이 있는지 · 확인 결과 · Moda 에이전트 */
  async settings(actor: Actor): Promise<PenpotSettingsView> {
    actor.assertOwner();
    const setting = await this.row(penpotSettings, { space_id: actor.requireSpace() });
    return new PenpotSettingsView(this.penpot.origin, setting ?? null);
  }

  /** Penpot 사람 칸 (2026-12-09): 팀 멤버 · 받지 않은 초대. 원본은 Penpot이라 늘 묻는다 (트랜잭션 밖) */
  async people(actor: Actor, roomId: string): Promise<PenpotPeopleView> {
    const team = await this.team(actor, roomId, false);
    return new PenpotPeopleView(
      await this.penpot.people(team.token, team.teamId),
      AgentLogins.MODA_EMAIL,
    );
  }

  /**
   * 관리자가 다루는 디자인 작업의 Penpot 팀과 관리자 토큰 (쓰기는 보관하지 않은 작업만, open).
   * 토큰을 푸는 읽기라 엔티티를 거친다 (access와 같음). 꺼졌으면 422 penpot_off, 팀이 아직 없으면 409 penpot_not_ready
   */
  async team(
    actor: Actor,
    roomId: string,
    open: boolean,
  ): Promise<{ token: string; teamId: string }> {
    actor.assertOwner();
    const { room } = await this.roomQuery.seat(actor, roomId, open);
    if (room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 다뤄요').because('not_design');
    const row = await this.row(penpotSettings, { space_id: room.space_id });
    const token = row ? PenpotSetting.restore(row).token(this.box) : null;
    if (!this.penpot.origin || !token)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    if (!room.penpot_team_id)
      throw new Conflict('Penpot을 아직 맞추지 않았어요').because('penpot_not_ready');
    return { token, teamId: room.penpot_team_id };
  }

  /** 맞출 작업: Penpot 팀이 있는 디자인 작업이면 그 행, 아니면 null */
  /** 시스템 · 관리자: 디자인 작업 하나 (팀이 아직 없어도) */
  async designRoom(actor: Actor, spaceId: string, roomId: string): Promise<RoomRow | null> {
    actor.assertOwnerOrSystem();
    const [room] = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms WHERE id = ${roomId} AND space_id = ${spaceId} AND kind = 'design'`;
    return room ?? null;
  }

  async teamOf(actor: Actor, spaceId: string, roomId: string): Promise<RoomRow | null> {
    actor.assertOwnerOrSystem();
    const [room] = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms
      WHERE id = ${roomId} AND space_id = ${spaceId} AND kind = 'design' AND penpot_team_id IS NOT NULL`;
    return room ?? null;
  }
}
