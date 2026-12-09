import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, NotFound, RuleViolation, type Sql } from '../../platform';
import { TaskRoomQuery } from '../../task';
import { ReviewQuery } from '../review/review.query';
import { rooms } from '../workshop.schema';
import type { RoomRow } from '../workshop.tables';
import type { ProjectRoomsInput, RoomListInput } from './room.input';
import { RoomDetailView, RoomListView, RoomView, ToolRoomListView } from './room.view';
import { RoomSeat } from './room-seat.policy';

// 작업 읽기 (docs/작업장.md 12.4 · 12.5): 관리자는 공간의 모든 작업, 에이전트는 그 일의 작업
@Injectable()
export class RoomQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly work: TaskRoomQuery,
  ) {
    super(db);
  }

  /** 목록 (주인): 프로젝트로 거를 수 있다 */
  async list(actor: Actor, req: RoomListInput): Promise<RoomListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms WHERE space_id = ${spaceId}
        ${req.projectId === null ? this.sql`` : this.sql`AND project_id = ${req.projectId}`}
      ORDER BY created_at DESC LIMIT 200`;
    return new RoomListView(rows.map((r) => new RoomView(r)));
  }

  /** MCP project_rooms (C2): 프로젝트의 보관하지 않은 작업. 에이전트가 읽는다 */
  async forProject(actor: Actor, req: ProjectRoomsInput): Promise<ToolRoomListView> {
    actor.assertCan(Actor.AGENT);
    const rows = await this.sql<RoomRow[]>`
      SELECT * FROM workshop.rooms
      WHERE space_id = ${actor.requireSpace()} AND project_id = ${req.projectId} AND state = 'active'
      ORDER BY created_at DESC LIMIT 100`;
    return new ToolRoomListView(rows);
  }

  /** 하나 (관리자): 작업 · 검토 먼저 · 회고 */
  async one(actor: Actor, id: string): Promise<RoomDetailView> {
    const room = await this.owned(actor, id);
    const now = new Date();
    return new RoomDetailView(
      new RoomView(room),
      {
        on: room.review_first,
        daily: room.review_daily,
        today: await ReviewQuery.today(this.sql, room.id, now),
      },
      room.retro,
    );
  }

  /** 주인의 쓰기 앞에: 공간의 보관하지 않은 작업 (없으면 404, 보관했으면 422) */
  async assertOpen(actor: Actor, id: string): Promise<void> {
    const room = await this.owned(actor, id);
    if (room.state === 'archived')
      throw new RuleViolation('보관한 작업이에요').because('room_archived');
  }

  /**
   * 결과물 · 판 · 댓글을 쓰는 자리 (12.2): 관리자는 공간의 작업, 에이전트는 그 일의 작업 (아니면 404).
   * open이면 보관한 작업은 422
   */
  async seat(actor: Actor, id: string, open: boolean): Promise<RoomSeat> {
    if (actor.kind === 'agent') {
      // 에이전트는 그 일이 가리키는 작업만 (W1b-3). 다른 작업은 있는지도 알리지 않는다
      if ((await this.work.roomOf(actor)) !== id) throw new NotFound('없는 작업이에요');
      const room = await this.row(rooms, { id, space_id: actor.requireSpace() });
      if (!room) throw new NotFound('없는 작업이에요');
      if (open && room.state === 'archived')
        throw new RuleViolation('보관한 작업이에요').because('room_archived');
      return RoomSeat.agent(room, actor.id ?? '');
    }
    const room = await this.owned(actor, id);
    if (open && room.state === 'archived')
      throw new RuleViolation('보관한 작업이에요').because('room_archived');
    return RoomSeat.owner(room, actor.id);
  }

  /** 에이전트: 그 일이 가리키는 작업 (대화를 열 때 고른 작업 · 일의 payload.room_id). 없으면 422 no_room */
  async workRoom(actor: Actor): Promise<string> {
    const id = await this.work.roomOf(actor);
    if (id === null) throw new RuleViolation('이 일에는 작업장의 작업이 없어요').because('no_room');
    return id;
  }

  private async owned(actor: Actor, id: string): Promise<RoomRow> {
    actor.assertOwner();
    const room = await this.row(rooms, { id, space_id: actor.requireSpace() });
    if (!room) throw new NotFound('없는 작업이에요');
    return room;
  }

  /** 보관하지 않은 작업의 프로젝트 · 사이트 (C, platform JobRooms: task의 스케줄 · browse 일의 대상). 없으면 null */
  static async liveRoom(
    sql: Sql,
    spaceId: string,
    roomId: string,
  ): Promise<{ projectId: string | null; siteId: string | null } | null> {
    const [row] = await sql<{ project_id: string | null; site_id: string | null }[]>`
      SELECT project_id, site_id FROM workshop.rooms
      WHERE id = ${roomId} AND space_id = ${spaceId} AND state = 'active'`;
    return row ? { projectId: row.project_id, siteId: row.site_id } : null;
  }

  /** 일들이 연 작업 (회차에 연 작업 카드, 2026-12-07, platform JobRooms: task의 대화 상세). 연 순서대로 */
  static async openedBy(
    sql: Sql,
    spaceId: string,
    taskIds: readonly string[],
    penpotUrl: (teamId: string, fileId: string) => string,
  ): Promise<
    { taskId: string; id: string; name: string; kind: string; state: string; link: string | null }[]
  > {
    // 여는 곳 (2026-12-07): 코드 작업은 마지막 링크 버전(PR), 디자인 작업은 적용하지 않은 마지막 AI 사본
    const rows = await sql<
      (Pick<RoomRow, 'id' | 'name' | 'kind' | 'state' | 'penpot_team_id'> & {
        opened_task_id: string;
        pr: string | null;
        ai_file_id: string | null;
      })[]
    >`
      SELECT r.id, r.name, r.kind, r.state, r.penpot_team_id, r.opened_task_id,
        (SELECT v.link->>'url' FROM workshop.item_versions v
           JOIN workshop.items i ON i.id = v.item_id
          WHERE i.room_id = r.id AND v.link IS NOT NULL
          ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS pr,
        (SELECT d.ai_file_id FROM workshop.design_files d
          WHERE d.room_id = r.id AND d.applied_at IS NULL
          ORDER BY d.id DESC LIMIT 1) AS ai_file_id
      FROM workshop.rooms r
      WHERE r.space_id = ${spaceId} AND r.opened_task_id = ANY(${taskIds as string[]}::uuid[])
      ORDER BY r.id`;
    return rows.map((r) => ({
      taskId: r.opened_task_id,
      id: r.id,
      name: r.name,
      kind: r.kind,
      state: r.state,
      link:
        r.kind === 'code'
          ? r.pr
          : r.kind === 'design' && r.ai_file_id && r.penpot_team_id
            ? penpotUrl(r.penpot_team_id, r.ai_file_id)
            : null,
    }));
  }
}
