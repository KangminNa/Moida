import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound, type Sql } from '../../platform';
import { RoomSeat } from '../room/room-seat.policy';
import { reviews } from '../workshop.schema';
import type { ReviewRow } from '../workshop.tables';
import { Review } from './review';

// 검토 읽기 (docs/작업장.md 14.6): 마감 작업이 볼 것, 검토 에이전트가 교정을 붙일 열린 검토, 작업의 오늘 수
@Injectable()
export class ReviewQuery extends BaseQuery {
  constructor(db: Database) {
    super(db);
  }

  /** 작업의 오늘(Asia/Seoul) 검토 수: 하루 수를 넘어 건너뛴 것은 빼고 */
  static async today(sql: Sql, roomId: string, now: Date): Promise<number> {
    const [row] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM workshop.reviews
      WHERE room_id = ${roomId} AND skip_reason IS DISTINCT FROM 'daily_limit'
        AND created_at >= date_trunc('day', ${now}::timestamptz AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul'`;
    return row?.n ?? 0;
  }

  /** 마감 작업 (서버 자신): 모은 시간이 지난 queued · 시간이 지난 open (먼저 온 것부터 100개) */
  async due(actor: Actor, now: Date): Promise<readonly { spaceId: string; id: string }[]> {
    actor.assertOwnerOrSystem();
    const waited = new Date(now.getTime() - Review.WAIT_MS);
    const overdue = new Date(now.getTime() - Review.OVERDUE_MS);
    const rows = await this.sql<{ space_id: string; id: string }[]>`
      SELECT space_id, id FROM workshop.reviews
      WHERE (state = 'queued' AND created_at <= ${waited}) OR (state = 'open' AND opened_at < ${overdue})
      ORDER BY created_at LIMIT 100`;
    return rows.map((r) => ({ spaceId: r.space_id, id: r.id }));
  }

  /**
   * 검토 에이전트가 교정(room_put 제안 · room_comment)을 붙일 검토: 그 일의 작업 토큰이 읽을 수 있고(payload reviewId)
   * 그 작업의 것이어야 한다 (아니면 404). 끝났으면 409 review_closed
   */
  async openFor(actor: Actor, reviewId: string, roomId: string): Promise<ReviewRow> {
    if (!actor.mayRead(reviewId)) throw new NotFound('없는 검토예요');
    const row = await this.row(reviews, {
      id: reviewId,
      space_id: RoomSeat.spaceOf(actor),
      room_id: roomId,
    });
    if (!row) throw new NotFound('없는 검토예요');
    Review.restore(row).assertOpen();
    return row;
  }
}
