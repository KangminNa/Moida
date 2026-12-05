import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, MemberDirectory, type Sql } from '../../platform';
import { penpotSettings } from '../workshop.schema';
import type { GrantRow, PenpotMemberRow, RoomRow } from '../workshop.tables';
import { PenpotGateway } from './penpot.gateway';
import { PenpotMemberLineView, PenpotSettingsView } from './penpot.view';
import { PenpotPlan, type PenpotWant } from './penpot-plan.policy';

/** 맞추기 상태 한 줄 + 작업 이름 */
type MemberLine = PenpotMemberRow & { room_name: RoomRow['name'] };

// Penpot 읽기 (docs/작업장.md 13.7): 설정 화면(관리자), 맞출 작업과 있어야 할 회원(관리자 · 서버 자신), 회원의 Penpot 자리
@Injectable()
export class PenpotQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly directory: MemberDirectory,
    private readonly penpot: PenpotGateway,
  ) {
    super(db);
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
