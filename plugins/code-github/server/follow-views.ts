import type { PullRepairRow, PullRow } from './tables';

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

/** PR 하나의 이어 고치기 (콘솔, O6a). repair는 켠 뒤의 마지막 고치기 */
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
      failed: ((repair?.checks as { name: string }[] | undefined) ?? []).map((c) => c.name),
    };
  }
}
