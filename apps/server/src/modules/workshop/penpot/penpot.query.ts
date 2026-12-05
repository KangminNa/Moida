import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Conflict,
  Database,
  MemberDirectory,
  NotFound,
  RuleViolation,
  SecretBox,
  type Sql,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { penpotMembers, penpotSettings } from '../workshop.schema';
import type { GrantRow, PenpotMemberRow, RoomRow } from '../workshop.tables';
import { PenpotGateway } from './penpot.gateway';
import { PenpotMemberLineView, PenpotSettingsView } from './penpot.view';
import { PenpotMember } from './penpot-member';
import { PenpotPlan, type PenpotWant } from './penpot-plan.policy';
import { PenpotSetting } from './penpot-setting';

/** 맞추기 상태 한 줄 + 작업 이름 */
type MemberLine = PenpotMemberRow & { room_name: RoomRow['name'] };

// Penpot 읽기 (docs/작업장.md 13.7): 설정 화면(관리자), 맞출 작업과 있어야 할 회원(관리자 · 서버 자신), 회원의 Penpot 자리
@Injectable()
export class PenpotQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly directory: MemberDirectory,
    private readonly penpot: PenpotGateway,
    private readonly box: SecretBox,
    private readonly roomQuery: RoomQuery,
  ) {
    super(db);
  }

  /**
   * Penpot로 열기의 갈 주소 (GET, 읽기만: GET 정리 G4, 2026-12-06). 관리자는 프로젝트, 회원은 들어왔으면 프로젝트 · 아니면 초대 받기.
   * 팀 · 초대가 아직 없으면 409 penpot_not_ready: 화면이 POST …/penpot/sync로 맞춘 뒤 다시 연다.
   * 초대 토큰을 푸는 읽기라 엔티티를 거친다 (access와 같음). 주소는 View가 아니라 302로만 나간다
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
    const notReady = new Conflict('Penpot을 아직 맞추지 않았어요').because('penpot_not_ready');
    if (!teamId || !projectId) throw notReady;
    if (seat.member === null) return this.penpot.projectUrl(teamId, projectId);
    const row = await this.row(penpotMembers, { room_id: roomId, member_id: seat.member });
    if (row?.joined) return this.penpot.projectUrl(teamId, projectId);
    const invite = row ? PenpotMember.restore(row).inviteToken(this.box) : null;
    if (!invite) throw notReady;
    return this.penpot.acceptUrl(invite);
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

  /** 설정 화면: 주소 · 토큰이 있는지 · 확인 결과 · 회원마다 맞추기 상태 */
  async settings(actor: Actor): Promise<PenpotSettingsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const setting = await this.row(penpotSettings, { space_id: spaceId });
    const lines = await this.sql<MemberLine[]>`
      SELECT m.*, r.name AS room_name FROM workshop.penpot_members m
      JOIN workshop.rooms r ON r.id = m.room_id
      WHERE m.space_id = ${spaceId} ORDER BY r.created_at DESC, m.id LIMIT 500`;
    const emails = await this.directory.profiles(
      this.sql,
      lines.map((l) => l.member_id),
    );
    return new PenpotSettingsView(
      this.penpot.origin,
      setting ?? null,
      lines.map(
        (l) => new PenpotMemberLineView(l, l.room_name, emails.get(l.member_id)?.email ?? null),
      ),
    );
  }

  /** 맞출 작업들: 그 작업, 또는 그 프로젝트의 디자인 작업 가운데 Penpot 팀이 있는 것 */
  async rooms(
    actor: Actor,
    spaceId: string,
    roomId: string | null,
    projectId: string | null,
  ): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<Pick<RoomRow, 'id'>[]>`
      SELECT id FROM workshop.rooms
      WHERE space_id = ${spaceId} AND kind = 'design' AND penpot_team_id IS NOT NULL
        AND (id = ${roomId} OR (${projectId}::uuid IS NOT NULL AND project_id = ${projectId}))`;
    return rows.map((r) => r.id);
  }

  /** 작업 하나와 Penpot 팀에 있어야 할 회원들. 팀이 아직 없으면 null */
  async plan(
    actor: Actor,
    spaceId: string,
    roomId: string,
  ): Promise<{ room: RoomRow; wanted: PenpotWant[] } | null> {
    actor.assertOwnerOrSystem();
    const [room] = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms WHERE id = ${roomId} AND space_id = ${spaceId}`;
    if (!room?.penpot_team_id) return null;
    const grants = await this.sql<GrantRow[]>`
      SELECT * FROM workshop.grants
      WHERE space_id = ${spaceId} AND state = 'active' AND member_id IS NOT NULL
        AND (room_id = ${room.id} OR (${room.project_id}::uuid IS NOT NULL AND project_id = ${room.project_id}))`;
    const profiles = await this.directory.profiles(
      this.sql,
      grants.map((g) => g.member_id ?? ''),
    );
    const emails = new Map([...profiles].map(([id, p]) => [id, p.email]));
    return { room, wanted: PenpotPlan.wanted(room, grants, emails) };
  }

  /**
   * 회원의 Penpot 자리 (platform MemberSeats, account의 OIDC가 부른다): 보관하지 않은 디자인 작업에
   * 살아 있는 참여가 있는가 (작업 · 그 프로젝트). 부르는 쪽 트랜잭션에서 돈다
   */
  static async seat(sql: Sql, spaceId: string, memberId: string): Promise<boolean> {
    const [row] = await sql<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM workshop.grants g
        JOIN workshop.rooms r ON r.space_id = g.space_id
          AND (r.id = g.room_id OR (g.project_id IS NOT NULL AND r.project_id = g.project_id))
        WHERE g.space_id = ${spaceId} AND g.member_id = ${memberId} AND g.state = 'active'
          AND r.kind = 'design' AND r.state = 'active') AS ok`;
    return row?.ok === true;
  }
}
