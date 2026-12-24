import type { MergePlanRow, PullRepairKind, PullRepairRow, PullRow } from './tables';

/** 켠 뒤의 마지막 고치기, 종류마다. plan은 마지막 머지 예약 */
export type PullSides = Partial<Record<PullRepairKind, PullRepairRow>> & { plan?: MergePlanRow };

/** 머지를 예약한 PR (반복 작업에게, O6c) */
export class PlanQueueView {
  constructor(
    private readonly rows: readonly {
      id: string;
      space_id: string;
      number: number;
      url: string;
    }[],
  ) {}

  toJSON() {
    return {
      pulls: this.rows.map((r) => ({
        id: r.id,
        spaceId: r.space_id,
        number: r.number,
        url: r.url,
      })),
    };
  }
}

/** PR 하나의 마지막 머지 예약 (콘솔, O6c) */
export class MergePlanView {
  constructor(private readonly plan: Readonly<MergePlanRow>) {}

  toJSON() {
    const { status, wait_for, wait_count, reason } = this.plan;
    return {
      status,
      /** 무엇을 기다리나. count는 해결되지 않은 의견 수 */
      waiting: status === 'waiting' ? { for: wait_for, count: wait_count } : null,
      reason,
    };
  }
}

/** 이어 고칠 PR (반복 작업에게) */
export class FollowQueueView {
  constructor(
    private readonly rows: readonly {
      id: string;
      space_id: string;
      number: number;
      head_sha: string;
      url: string;
      base: string;
      next: 'step' | 'read' | 'pass';
    }[],
  ) {}

  toJSON() {
    return {
      pulls: this.rows.map((r) => ({
        id: r.id,
        spaceId: r.space_id,
        number: r.number,
        headSha: r.head_sha,
        url: r.url,
        base: r.base,
        next: r.next,
      })),
    };
  }
}

/** 리뷰 의견을 읽거나 답글을 올릴 PR (반복 작업에게, O6b) */
export class ReviewQueueView {
  constructor(
    private readonly rows: readonly {
      id: string;
      space_id: string;
      number: number;
      head_sha: string;
      url: string;
      read: boolean;
      reply: boolean;
    }[],
  ) {}

  toJSON() {
    return {
      pulls: this.rows.map((r) => ({
        id: r.id,
        spaceId: r.space_id,
        number: r.number,
        headSha: r.head_sha,
        url: r.url,
        read: r.read,
        reply: r.reply,
      })),
    };
  }
}

/** PR 하나의 리뷰 이어 고치기 (콘솔, O6b). 의견은 GET …/pulls/:id/review-items */
export class PullReviewView {
  constructor(
    private readonly pull: Readonly<PullRow>,
    private readonly repair: Readonly<PullRepairRow> | null,
  ) {}

  toJSON() {
    return {
      on: this.pull.review_followed_at !== null,
      stop: this.pull.review_stop,
      status: this.repair?.status ?? null,
      reason: this.repair?.reason ?? null,
    };
  }
}

/** PR 하나의 CI 이어 고치기 (콘솔, O6a). repair는 켠 뒤의 마지막 고치기 */
export class PullFollowView {
  constructor(
    private readonly pull: Readonly<PullRow>,
    private readonly repair: Readonly<PullRepairRow> | null,
  ) {}

  toJSON() {
    const { pull, repair } = this;
    return {
      on: pull.followed_at !== null,
      chatId: pull.chat_id,
      /** 스스로 멈춘 까닭 (켜져 있지만 더 하지 않는다) */
      stop: pull.follow_stop,
      attempt: repair?.attempt ?? 0,
      status: repair?.status ?? null,
      /** status가 held일 때, 사람이 보고 올려야 하는 까닭 */
      reason: repair?.reason ?? null,
      failed: ((repair?.checks as { name: string }[] | undefined) ?? []).map((c) => c.name),
    };
  }
}
