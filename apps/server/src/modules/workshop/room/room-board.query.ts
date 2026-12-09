import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type Sql } from '../../platform';
import type { RoomKind } from '../workshop.tables';
import type { RoomBoardInput } from './room.input';
import {
  type BoardFlowRow,
  type BoardOutputRow,
  type BoardRoomRow,
  RoomBoardView,
} from './room-board.view';

// 프로젝트 판 읽기 (콘솔 K1, docs/작업장.md 19장). 관리자만. 프로젝트는 task의 것이라 값으로만 보고,
// 없거나 다른 공간의 프로젝트면 빈 판이다 (작업 목록과 같은 규칙). 보관한 작업은 뺀다
@Injectable()
export class RoomBoardQuery extends BaseQuery {
  /** 흐름의 차례 (브라우저 자료 → 디자인 → 코드). 영상은 그 작업 종류가 생길 때 여기에 더한다 */
  static readonly LANES: readonly RoomKind[] = ['browser', 'design', 'code', 'video'];
  /** 지금은 만들지 않는 종류: 작업이 남아 있을 때만 레인이 된다 */
  static readonly OLD_LANES: readonly RoomKind[] = ['blog'];
  /** 결과물 한 줄에 싣는 수 (G1) */
  static readonly OUTPUTS_MAX = 40;

  async board(actor: Actor, req: RoomBoardInput): Promise<RoomBoardView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rooms = await this.sql<BoardRoomRow[]>`
      SELECT r.id, r.kind, r.name, r.state, r.updated_at,
        last.n AS last_n, last.kind AS last_kind, last.created_at AS last_at,
        (SELECT count(*)::int FROM workshop.handoffs h WHERE h.to_room_id = r.id) AS handoffs_in
      FROM workshop.rooms r
      LEFT JOIN LATERAL (
        SELECT v.n, i.kind, v.created_at FROM workshop.items i
        JOIN workshop.item_versions v ON v.item_id = i.id
        WHERE i.room_id = r.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1
      ) last ON true
      WHERE r.space_id = ${spaceId} AND r.project_id = ${req.projectId} AND r.state = 'active'
      ORDER BY r.updated_at DESC, r.id DESC LIMIT 200`;
    const flow = await this.sql<BoardFlowRow[]>`
      SELECT f.kind AS from_kind, t.kind AS to_kind, count(*)::int AS count, max(h.created_at) AS last_at
      FROM workshop.handoffs h
      JOIN workshop.rooms f ON f.id = h.from_room_id
      JOIN workshop.rooms t ON t.id = h.to_room_id
      WHERE h.space_id = ${spaceId} AND f.project_id = ${req.projectId}
      GROUP BY f.kind, t.kind ORDER BY f.kind, t.kind`;
    // 결과물 한 줄 (G1, 2026-12-06): 프로젝트의 보관하지 않은 작업의 결과물마다 마지막 버전, 최근 것부터
    const outputs = await this.sql<BoardOutputRow[]>`
      SELECT i.id AS item_id, i.kind AS item_kind, i.title, i.room_id, r.name AS room_name, r.kind AS room_kind,
        v.id AS version_id, v.n, v.mime, v.link, v.note, v.by_kind, v.created_at
      FROM workshop.items i
      JOIN workshop.rooms r ON r.id = i.room_id
      JOIN LATERAL (
        SELECT * FROM workshop.item_versions x WHERE x.item_id = i.id ORDER BY x.n DESC LIMIT 1
      ) v ON true
      WHERE r.space_id = ${spaceId} AND r.project_id = ${req.projectId} AND r.state = 'active'
      ORDER BY v.created_at DESC, v.id DESC LIMIT ${RoomBoardQuery.OUTPUTS_MAX}`;
    const kinds = [
      ...RoomBoardQuery.LANES,
      ...RoomBoardQuery.OLD_LANES.filter((k) => rooms.some((r) => r.kind === k)),
    ];
    return new RoomBoardView(
      kinds.map((kind) => ({ kind, rooms: rooms.filter((r) => r.kind === kind) })),
      flow,
      outputs,
    );
  }

  /**
   * 시안 고르기의 Penpot 시안 (G3, 2026-12-06): 보낸 순서대로 그 공간의 보관하지 않은 작업의 그림 버전.
   * task가 offer_drafts에서 JobRooms로 묻는다 (task는 workshop을 가져오지 못한다). 없거나 그림이 아니면 그 자리는 null
   */
  static async draftVersions(
    sql: Sql,
    spaceId: string,
    ids: readonly string[],
  ): Promise<({ versionId: string; itemId: string; roomId: string; title: string } | null)[]> {
    const rows = await sql<{ id: string; item_id: string; room_id: string; title: string }[]>`
      SELECT v.id, v.item_id, i.room_id, i.title
      FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE v.id = ANY(${ids as string[]}::uuid[]) AND r.space_id = ${spaceId} AND r.state = 'active'
        AND v.mime LIKE 'image/%'`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => {
      const r = byId.get(id);
      return r ? { versionId: r.id, itemId: r.item_id, roomId: r.room_id, title: r.title } : null;
    });
  }

  /** "이 파일" 참조 (콘솔 U4c): 보관하지 않은 디자인 작업의 Penpot 결과물을 보낸 순서대로. 없으면 null */
  static async designItems(
    sql: Sql,
    spaceId: string,
    ids: readonly string[],
  ): Promise<({ itemId: string; roomId: string; title: string } | null)[]> {
    if (ids.length === 0) return [];
    const rows = await sql<{ id: string; room_id: string; title: string }[]>`
      SELECT i.id, i.room_id, i.title
      FROM workshop.items i
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE i.id = ANY(${ids as string[]}::uuid[]) AND r.space_id = ${spaceId} AND r.state = 'active'
        AND r.kind = 'design' AND i.kind = 'penpot'`;
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => {
      const r = byId.get(id);
      return r ? { itemId: r.id, roomId: r.room_id, title: r.title } : null;
    });
  }
}
