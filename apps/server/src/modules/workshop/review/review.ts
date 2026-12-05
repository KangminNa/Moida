import {
  BaseEntity,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  ValueList,
} from '../../platform';
import {
  REVIEW_VERDICT,
  type ReviewNew,
  type ReviewRow,
  type ReviewSkipReason,
} from '../workshop.tables';
import { ReviewView } from './review.view';

// 검토 하나 (workshop.reviews, docs/작업장.md 14.6, W3e-2): "검토 먼저"를 켠 작업에서 회원 · 에이전트가 저장한 버전마다 하나.
//   queued  버전이 저장되면 (하루 수를 넘었으면 바로 skipped daily_limit)
//   open    WAIT_MS 동안 모은 뒤 그 버전이 아직 마지막이면 검토 에이전트의 일(room_review)을 연다. 아니면 skipped newer
//   done    검토 에이전트가 판정(room_review_done). 고칠 것 · 다시는 제안이나 댓글이 하나 이상 있어야 한다
//   failed  OVERDUE_MS 안에 판정이 없으면
// 상태는 앞으로만 (트리거가 지킨다). 담당은 task-kinds.json의 agent reviewer (검토자 에이전트)
export class Review extends TableEntity<ReviewRow, ReviewNew> {
  static readonly CHANGED = 'workshop.review.changed';
  /** 버전을 잇달아 저장하면 마지막 것만 본다 */
  static readonly WAIT_MS = 2 * 60_000;
  static readonly OVERDUE_MS = 30 * 60_000;
  /** 사람이 기다리는 대화보다 뒤, 루프 일보다 앞 */
  private static readonly PRIORITY = -3;

  static queue(
    fields: { spaceId: string; roomId: string; itemId: string; itemVersionId: string },
    full: boolean,
    now: Date,
  ): Review {
    const review = new Review(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        item_id: fields.itemId,
        item_version_id: fields.itemVersionId,
        state: full ? 'skipped' : 'queued',
        skip_reason: full ? 'daily_limit' : null,
        ended_at: full ? now : null,
        created_at: now,
      },
      true,
    );
    review.touch();
    return review;
  }

  static restore(row: ReviewRow): Review {
    return new Review(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  get itemVersionId(): string {
    return this.row.item_version_id;
  }

  /** 마감 작업이 볼 때가 됐나: 모은 시간이 지난 queued, 시간이 지난 open */
  due(now: Date): boolean {
    const t = now.getTime();
    if (this.row.state === 'queued') return t - this.row.created_at.getTime() >= Review.WAIT_MS;
    return (
      this.row.state === 'open' && t - (this.row.opened_at ?? now).getTime() > Review.OVERDUE_MS
    );
  }

  /**
   * 마감 작업의 한 걸음. queued면: 꺼졌으면 off, 더 새 버전이 있으면 newer로 건너뛰고, 아니면 일을 연다.
   * open이면 시간이 지났을 때 failed. 두 번 불려도 같다
   */
  advance(
    target: { on: boolean; latest: boolean; title: string; n: number } | null,
    now: Date,
  ): void {
    if (!this.due(now)) return;
    if (this.row.state === 'open') {
      this.end('failed', now);
      return;
    }
    if (target === null || !target.on || !target.latest) {
      this.skip(target?.on ? 'newer' : 'off', now);
      return;
    }
    this.put('state', 'open');
    this.put('opened_at', now);
    this.record(
      new DomainEvent('task.task.requested', 1, this.row.space_id, {
        requestId: `room-review:${this.id}`,
        kind: 'room_review',
        title: `검토 · ${target.title} v${target.n}`.slice(0, 200),
        instruction: `작업장 결과물의 새 버전을 검토해요. review_id: ${this.id}, item_id: ${this.row.item_id}, item_version_id: ${this.row.item_version_id}`,
        payload: {
          room_id: this.row.room_id,
          reviewId: this.id,
          itemId: this.row.item_id,
          itemVersionId: this.row.item_version_id,
        },
        priority: Review.PRIORITY,
      }),
    );
    this.touch();
  }

  /** 교정(제안 · 댓글)을 붙일 수 있나: 열린 검토만 (아니면 409) */
  assertOpen(): void {
    if (this.row.state !== 'open') throw new Conflict('끝난 검토예요').because('review_closed');
  }

  /** 판정 (검토 에이전트). linked는 이 검토가 남긴 제안 · 댓글 수 */
  finish(verdict: string, summary: string, linked: number, now: Date): void {
    this.assertOpen();
    if (!ValueList.has(REVIEW_VERDICT, verdict))
      throw new RuleViolation('판정은 pass · fix · reject예요').because('review_verdict');
    const text = summary.trim();
    if (text.length < 1 || text.length > 500)
      throw new RuleViolation('요약은 1~500자예요').because('review_summary');
    if (verdict !== 'pass' && linked === 0)
      throw new RuleViolation('고칠 것 · 다시는 제안이나 댓글을 먼저 남겨요').because(
        'review_empty',
      );
    this.put('verdict', verdict);
    this.put('summary', text);
    this.end('done', now);
  }

  view(): ReviewView {
    return new ReviewView(this.row);
  }

  private skip(reason: ReviewSkipReason, now: Date): void {
    this.put('skip_reason', reason);
    this.end('skipped', now);
  }

  private end(state: 'done' | 'skipped' | 'failed', now: Date): void {
    this.put('state', state);
    this.put('ended_at', now);
    this.touch();
  }

  private touch(): void {
    this.record(
      new DomainEvent(Review.CHANGED, 1, this.row.space_id, {
        roomId: this.row.room_id,
        itemId: this.row.item_id,
        reviewId: this.id,
        state: this.row.state,
      }),
    );
  }
}
