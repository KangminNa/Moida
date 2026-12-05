import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, NotFound } from '../../platform';
import { Review } from './review';
import type { ReviewDoneInput } from './review.input';
import { ReviewQuery } from './review.query';
import { ReviewRepository } from './review.repository';
import type { ReviewView } from './review.view';

// 검토 쓰기 (docs/작업장.md 14.6, W3e-2): 버전이 저장되면 줄 세우기(처리기), 때가 되면 일 열기 · 시간 넘김(마감 작업),
// 검토 에이전트의 판정. 관리자가 저장한 버전은 검토하지 않는다 (관리자가 곧 검토하는 사람)
@Injectable()
export class ReviewService extends BaseService {
  constructor(db: Database) {
    super(db);
  }

  /** 버전 저장 (workshop.item.versioned, 서버 자신). 꺼진 작업 · 관리자의 버전 · 이미 있으면 그대로 */
  queue(actor: Actor, spaceId: string, itemId: string, n: number, byKind: string): Promise<void> {
    actor.assertOwnerOrSystem();
    if (byKind === 'owner') return Promise.resolve();
    return this.transaction(async (tx) => {
      const repo = new ReviewRepository(tx);
      const version = await repo.version(spaceId, itemId, n);
      if (!version?.on || (await repo.hasFor(version.versionId))) return;
      const now = new Date();
      const today = await ReviewQuery.today(tx, version.roomId, now);
      const review = Review.queue(
        { spaceId, roomId: version.roomId, itemId, itemVersionId: version.versionId },
        today >= version.daily,
        now,
      );
      await repo.save(review);
    });
  }

  /** 마감 작업의 한 걸음 (서버 자신): 일 열기 · 건너뛰기 · 시간 넘김 */
  advance(actor: Actor, spaceId: string, id: string, now: Date): Promise<void> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const repo = new ReviewRepository(tx);
      const review = await repo.lock(spaceId, id);
      if (!review.due(now)) return;
      review.advance(await repo.target(review), now);
      await repo.save(review);
    });
  }

  /** 판정 (MCP room_review_done): 그 검토 일의 작업 토큰만 (payload reviewId), 아니면 404 */
  async finish(actor: Actor, req: ReviewDoneInput): Promise<ReviewView> {
    if (!actor.mayRead(req.reviewId)) throw new NotFound('없는 검토예요');
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = new ReviewRepository(tx);
      const review = await repo.lock(spaceId, req.reviewId);
      review.finish(req.verdict, req.summary, await repo.linked(review.id), new Date());
      await repo.save(review);
      return review.view();
    });
  }
}
