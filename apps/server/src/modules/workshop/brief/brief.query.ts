import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database } from '../../platform';
import { HandoffQuery } from '../room/handoff.query';
import { RoomQuery } from '../room/room.query';
import { TemplateQuery } from '../template/template.query';
import { rooms } from '../workshop.schema';
import type { BriefLineRow } from '../workshop.tables';
import { BriefView, type RoomChangeRow, RoomJobView } from './brief.view';
import { BriefLine } from './brief-line';

// 작업 기억 읽기 (작업장 W3a, docs/작업장.md 14.1): 화면(주인 · 참여한 회원)과 에이전트의 일(next_jobs의 room)
@Injectable()
export class BriefQuery extends BaseQuery {
  /** 최근에 끝낸 줄 (화면) */
  private static readonly ENDED = 20;
  /** 지난번 이후 바뀐 것 (지시문) */
  private static readonly CHANGES = 20;
  /** 에이전트가 쓴 줄이 아직 없을 때 볼 기간 */
  private static readonly FIRST_DAYS = 14;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly templates: TemplateQuery,
    private readonly handoffs: HandoffQuery,
  ) {
    super(db);
  }

  /** 작업의 기억 (참여한 사람은 모두 본다, 쓰기는 주인만). 참여하지 않은 작업은 404 */
  async forRoom(actor: Actor, roomId: string): Promise<BriefView> {
    const seat = await this.rooms.seat(actor, roomId, false);
    const live = await this.sql<BriefLineRow[]>`
      SELECT * FROM workshop.brief_lines WHERE room_id = ${seat.room.id} AND ended_at IS NULL
      ORDER BY created_at`;
    const ended = await this.sql<BriefLineRow[]>`
      SELECT * FROM workshop.brief_lines WHERE room_id = ${seat.room.id} AND ended_at IS NOT NULL
      ORDER BY ended_at DESC LIMIT ${BriefQuery.ENDED}`;
    return new BriefView(live, ended, actor.kind === 'owner', BriefLine.ROOM_MAX);
  }

  /**
   * 일을 빌려 줄 때 (platform JobRooms, task의 JobService가 부른다): 작업 · 끝내지 않은 줄 ·
   * 에이전트가 마지막으로 기억을 쓴 뒤(없으면 최근 14일) 새 판 · 댓글. 없는 작업이면 null
   */
  async forJob(actor: Actor, spaceId: string, roomId: string): Promise<RoomJobView | null> {
    actor.assertCan(Actor.RUN);
    const room = await this.row(rooms, { id: roomId, space_id: spaceId });
    if (!room) return null;
    const lines = await this.sql<BriefLineRow[]>`
      SELECT * FROM workshop.brief_lines WHERE room_id = ${room.id} AND ended_at IS NULL
      ORDER BY created_at`;
    const [last] = await this.sql<{ at: Date | null }[]>`
      SELECT max(created_at) AS at FROM workshop.brief_lines
      WHERE room_id = ${room.id} AND by_kind = 'agent'`;
    const since = last?.at ?? null;
    const from = since ?? new Date(Date.now() - BriefQuery.FIRST_DAYS * 86_400_000);
    const changes = await this.sql<RoomChangeRow[]>`
      SELECT * FROM (
        SELECT 'version' AS change, v.n, v.by_kind, v.note, v.created_at, i.title, NULL AS body
        FROM workshop.item_versions v JOIN workshop.items i ON i.id = v.item_id
        WHERE i.room_id = ${room.id} AND v.created_at > ${from}
        UNION ALL
        SELECT 'comment', NULL, c.by_kind, NULL, c.created_at, NULL, c.body
        FROM workshop.comments c
        WHERE c.room_id = ${room.id} AND c.created_at > ${from}
      ) x ORDER BY created_at DESC LIMIT ${BriefQuery.CHANGES}`;
    return new RoomJobView(
      room,
      lines,
      [...changes].reverse(),
      since,
      await this.templates.forJob(actor, room.id),
      await this.handoffs.received(spaceId, room.id),
    );
  }
}
