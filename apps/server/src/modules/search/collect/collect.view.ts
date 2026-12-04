import type { CollectRow, TopicRow } from '../search.tables';

// 수집 · 주제 칸 · 요청 글의 응답 모양 (docs/검색.md 13e · 17장)

/** 수집 한 줄 (관리자) */
export class CollectView {
  constructor(
    private readonly row: Readonly<
      Pick<
        CollectRow,
        | 'id'
        | 'topic_id'
        | 'q'
        | 'why'
        | 'slot'
        | 'status'
        | 'cards'
        | 'note'
        | 'created_at'
        | 'finished_at'
      >
    >,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      topicId: r.topic_id,
      q: r.q,
      why: r.why,
      slot: r.slot,
      status: r.status,
      cards: r.cards,
      note: r.note,
      createdAt: r.created_at.toISOString(),
      finishedAt: r.finished_at?.toISOString() ?? null,
    };
  }
}

/** 주제 칸 하나 (관리자) */
export class TopicView {
  constructor(
    private readonly row: Readonly<
      Pick<
        TopicRow,
        | 'id'
        | 'category'
        | 'region'
        | 'status'
        | 'created_by'
        | 'requests'
        | 'version'
        | 'created_at'
      >
    >,
    private readonly subscribers: number | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      category: r.category,
      region: r.region,
      status: r.status,
      createdBy: r.created_by,
      requests: r.requests,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      subscribers: this.subscribers,
    };
  }
}

/** 수집 목록 + 오늘 쓴 수 · 하루 한도 */
export class CollectListView {
  constructor(
    private readonly items: readonly CollectView[],
    private readonly today: { daily: number; request: number; limit: number },
  ) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()), today: { ...this.today } };
  }
}

/** 주제 칸 목록 */
export class TopicListView {
  constructor(private readonly items: readonly TopicView[]) {}

  toJSON() {
    return { items: this.items.map((i) => i.toJSON()) };
  }
}

/** 수집 일이 받는 것 (MCP search_collect_brief). 카드 제목은 바깥 자료다 */
export class CollectBriefView {
  constructor(
    private readonly row: Readonly<Pick<CollectRow, 'id' | 'q' | 'reading' | 'why' | 'created_at'>>,
    private readonly topic: Readonly<Pick<TopicRow, 'category' | 'region'>> | null,
    private readonly categories: readonly string[],
    private readonly known: readonly string[],
    private readonly limits: { cardsMax: number; saved: number; deadline: Date },
  ) {}

  toJSON() {
    const r = this.row;
    return {
      collect_id: r.id,
      q: r.q,
      why: r.why,
      reading: r.reading as Record<string, unknown>,
      topic: this.topic ? { category: this.topic.category, region: this.topic.region } : null,
      categories: [...this.categories],
      known: [...this.known],
      rules: {
        cards_max: this.limits.cardsMax,
        saved: this.limits.saved,
        deadline: this.limits.deadline.toISOString(),
      },
    };
  }
}

/** 수집을 마친 답 (MCP finish_collect) */
export class FinishedCollectView {
  constructor(
    private readonly cards: number,
    private readonly topic: Readonly<Pick<TopicRow, 'id' | 'status'>> | null,
  ) {}

  toJSON() {
    return {
      status: 'done',
      cards: this.cards,
      topic: this.topic ? { id: this.topic.id, status: this.topic.status } : null,
    };
  }
}

/** 요청 글을 받았다: 그 구독 · 수집 */
export class RequestedView {
  constructor(
    private readonly subscriptionId: string,
    private readonly collect: Readonly<Pick<CollectRow, 'id' | 'status'>>,
  ) {}

  toJSON() {
    return {
      subscriptionId: this.subscriptionId,
      collect: { id: this.collect.id, status: this.collect.status },
    };
  }
}
