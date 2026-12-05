import { TableRepository } from '../../platform';
import { reviews } from '../workshop.schema';
import type { ReviewRow } from '../workshop.tables';
import { Review } from './review';

// workshop.reviews ↔ Review. 버전 · 작업 설정은 같은 스키마의 표를 이어 읽는다
export class ReviewRepository extends TableRepository<ReviewRow, Review> {
  protected readonly table = reviews;
  protected readonly noun = '검토';

  protected toEntity(row: ReviewRow): Review {
    return Review.restore(row);
  }

  /** 저장된 버전 (결과물 · 번호로) 과 그 작업의 검토 설정. 보관한 작업은 꺼진 것으로 본다 */
  async version(
    spaceId: string,
    itemId: string,
    n: number,
  ): Promise<{ versionId: string; roomId: string; on: boolean; daily: number } | null> {
    const [row] = await this.sql<
      { version_id: string; room_id: string; on: boolean; daily: number }[]
    >`
      SELECT v.id AS version_id, r.id AS room_id, (r.review_first AND r.state = 'active') AS on,
        r.review_daily AS daily
      FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE i.id = ${itemId} AND i.space_id = ${spaceId} AND v.n = ${n}`;
    return row
      ? { versionId: row.version_id, roomId: row.room_id, on: row.on, daily: row.daily }
      : null;
  }

  /** 이 버전의 검토가 이미 있나 (처리기가 두 번 불려도 하나) */
  hasFor(itemVersionId: string): Promise<boolean> {
    return this.exists(reviews, { item_version_id: itemVersionId });
  }

  /** 일을 열 때 볼 것: 작업이 켜져 있나 · 그 버전이 아직 마지막인가 · 결과물 제목 · 번호 */
  async target(
    review: Review,
  ): Promise<{ on: boolean; latest: boolean; title: string; n: number } | null> {
    const [row] = await this.sql<{ on: boolean; latest: boolean; title: string; n: number }[]>`
      SELECT (r.review_first AND r.state = 'active') AS on, i.title, v.n,
        v.n = (SELECT max(n) FROM workshop.item_versions WHERE item_id = i.id) AS latest
      FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE v.id = ${review.itemVersionId}`;
    return row ?? null;
  }

  /** 이 검토가 남긴 제안 · 댓글 수 */
  async linked(reviewId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT (SELECT count(*) FROM workshop.comments WHERE review_id = ${reviewId})::int
        + (SELECT count(*) FROM workshop.suggestions WHERE review_id = ${reviewId})::int
        + (SELECT count(*) FROM workshop.design_runs WHERE review_id = ${reviewId})::int AS n`;
    return row?.n ?? 0;
  }
}
