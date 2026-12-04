import type { CollectRow, SubscriptionRow } from '../search.tables';

// 구독의 응답 모양 (docs/검색.md 13d · 13e). 가입한 사람 본인만 본다

/** 구독 하나 */
export class SubscriptionView {
  constructor(
    private readonly row: Readonly<
      Pick<
        SubscriptionRow,
        'id' | 'q' | 'cadence' | 'format' | 'status' | 'version' | 'created_at' | 'stopped_at'
      >
    >,
    private readonly collect: Readonly<Pick<CollectRow, 'status' | 'cards'>> | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      q: r.q,
      cadence: r.cadence,
      format: r.format,
      status: r.status,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      stoppedAt: r.stopped_at?.toISOString() ?? null,
      collect: this.collect ? { status: this.collect.status, cards: this.collect.cards } : null,
    };
  }
}

/** 내 구독: 되풀이 구독 · 요청한 글(최근 20개) · 한도 */
export class SubscriptionListView {
  constructor(
    private readonly subscriptions: readonly SubscriptionView[],
    private readonly requests: readonly SubscriptionView[],
    private readonly limits: { subscriptionsMax: number; requestsOpen: number },
  ) {}

  toJSON() {
    return {
      subscriptions: this.subscriptions.map((s) => s.toJSON()),
      requests: this.requests.map((s) => s.toJSON()),
      limits: { ...this.limits },
    };
  }
}

/** 해지 링크로 연 화면: 무엇의 구독인지 · 지금 상태 */
export class UnsubscribeView {
  constructor(private readonly row: Readonly<Pick<SubscriptionRow, 'q' | 'status'>>) {}

  toJSON() {
    return { q: this.row.q, status: this.row.status };
  }
}
