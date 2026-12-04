import type { CardRow } from '../search.tables';

// 카드의 응답 모양 (docs/검색.md 13.3). 콘솔 · 넣은 쪽이 본다. 검색 결과의 카드 한 장은 search.view의 CardHitView

/** 카드 한 장 (콘솔 · 넣은 결과) */
export class CardView {
  constructor(private readonly row: Readonly<CardRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      category: r.category,
      title: r.title,
      line: r.line,
      facts: r.facts as Record<string, string | boolean>,
      region: r.region,
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      topics: r.topics,
      quote: r.quote,
      url: r.url,
      sourceName: r.source_name,
      license: r.license,
      fetchedAt: r.fetched_at.toISOString(),
      visibility: r.visibility,
      expiresAt: r.expires_at?.toISOString() ?? null,
      replacedBy: r.replaced_by,
      createdBy: r.created_by,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 카드를 넣은 결과: saved(새로) · duplicate(같은 내용이 이미 있음) · replaced(옛 카드를 바꿈) */
export class CardReceiptView {
  constructor(
    private readonly card: CardView,
    private readonly status: 'saved' | 'duplicate' | 'replaced',
  ) {}

  toJSON() {
    return { status: this.status, card: this.card.toJSON() };
  }
}

/** 콘솔의 카드 목록 한 쪽 (최근 것부터) */
export class CardPageView {
  constructor(
    private readonly rows: readonly Readonly<CardRow>[],
    private readonly next: string | null,
  ) {}

  toJSON() {
    return { items: this.rows.map((r) => new CardView(r).toJSON()), next: this.next };
  }
}
