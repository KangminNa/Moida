import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound } from '../../platform';
import { rooms } from '../workshop.schema';
import { HandoffJobView, type HandoffLineRow, HandoffListView } from './handoff.view';
import { HandoffFiles } from './handoff-file.policy';

// 넘김 읽기 (H 넘겨주기, docs/작업장.md 18.3): 관리자 화면의 받은 것 · 넘긴 것, 에이전트의 일 · 도구의 받은 것
@Injectable()
export class HandoffQuery extends BaseQuery {
  /** 화면에 싣는 줄 (쪽마다) */
  private static readonly LIST = 50;
  /** 일 · 도구에 싣는 받은 것 */
  static readonly JOB = 10;
  /** 일 · 도구에 싣는 글의 앞부분 */
  static readonly BODY_MAX = 2000;

  constructor(db: Database) {
    super(db);
  }

  /** 작업 하나의 받은 것 · 넘긴 것 (관리자만). 없는 작업 404 */
  async list(actor: Actor, roomId: string): Promise<HandoffListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    if (!(await this.exists(rooms, { id: roomId, space_id: spaceId })))
      throw new NotFound('없는 작업이에요');
    const [received, sent] = await Promise.all([
      this.lines(spaceId, 'to', roomId, HandoffQuery.LIST, false),
      this.lines(spaceId, 'from', roomId, HandoffQuery.LIST, false),
    ]);
    return new HandoffListView(received, sent);
  }

  /**
   * 작업이 받은 것 (최근 10개, 일의 room.received · MCP room). 작업을 이미 본 쪽(BriefQuery.forJob · ItemQuery.forWork)이 부른다
   */
  async received(spaceId: string, roomId: string): Promise<HandoffJobView[]> {
    const rows = await this.lines(spaceId, 'to', roomId, HandoffQuery.JOB, true);
    return rows.map((r) => new HandoffJobView(r, HandoffQuery.BODY_MAX, HandoffFiles.list(r)));
  }

  private lines(
    spaceId: string,
    side: 'to' | 'from',
    roomId: string,
    limit: number,
    withBody: boolean,
  ): Promise<HandoffLineRow[]> {
    const at = side === 'to' ? this.sql`h.to_room_id` : this.sql`h.from_room_id`;
    return this.sql<HandoffLineRow[]>`
      SELECT h.*, fr.name AS from_name, fr.kind AS from_kind, tr.name AS to_name, tr.kind AS to_kind,
        i.id AS item_id, i.title AS item_title, i.kind AS item_kind,
        v.n, v.mime, v.bytes, v.link, v.output_id, v.blob_hash, v.source_blob_hash, v.source_bytes,
        octet_length(v.body) AS body_bytes,
        (SELECT count(*) FROM workshop.card_pages cp WHERE cp.item_version_id = v.id)::int AS pages,
        ${withBody ? this.sql`left(v.body, ${HandoffQuery.BODY_MAX + 1})` : this.sql`NULL`} AS body
      FROM workshop.handoffs h
      JOIN workshop.rooms fr ON fr.id = h.from_room_id
      JOIN workshop.rooms tr ON tr.id = h.to_room_id
      JOIN workshop.item_versions v ON v.id = h.item_version_id
      JOIN workshop.items i ON i.id = v.item_id
      WHERE h.space_id = ${spaceId} AND ${at} = ${roomId}
      ORDER BY h.created_at DESC LIMIT ${limit}`;
  }
}
