import type { CardRow } from '../search.tables';

// 검색 결과의 응답 모양 (docs/검색.md 13.3). 방문자 · 에이전트 · 시험대가 같은 모양을 받고 시험대만 근거를 더 받는다

/** 결과의 카드 한 장 (공개 칸 + 점수 · 근거) */
export class CardHitView {
  constructor(
    private readonly row: Readonly<
      Pick<
        CardRow,
        | 'id'
        | 'kind'
        | 'category'
        | 'title'
        | 'line'
        | 'facts'
        | 'region'
        | 'starts_on'
        | 'ends_on'
        | 'url'
        | 'source_name'
      >
    >,
    private readonly score: number,
    private readonly why: readonly string[],
  ) {}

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
      url: r.url,
      sourceName: r.source_name,
      score: this.score,
      why: [...this.why],
    };
  }
}

/** 검색 결과: 질문 읽기 · 모집단 · 카드 */
export class SearchResultView {
  constructor(
    private readonly key: string,
    private readonly reading: {
      words: readonly string[];
      region: string | null;
      from: string | null;
      to: string | null;
      categories: readonly string[];
    },
    private readonly population: { hash: string; size: number },
    private readonly cards: readonly CardHitView[],
    private readonly related: readonly CardHitView[],
  ) {}

  toJSON() {
    const r = this.reading;
    return {
      key: this.key,
      reading: {
        words: [...r.words],
        region: r.region,
        from: r.from,
        to: r.to,
        categories: [...r.categories],
      },
      population: { ...this.population },
      cards: this.cards.map((c) => c.toJSON()),
      related: this.related.map((c) => c.toJSON()),
    };
  }
}

/** 시험대 (관리자): 결과 + 쓴 규칙 · 가중치 판 · 관련으로 본 카테고리. 기록하지 않는다 */
export class SearchPlanView {
  constructor(
    private readonly result: SearchResultView,
    private readonly ruleIds: readonly string[],
    private readonly weightsSeq: number,
    private readonly relatedCategories: readonly string[],
  ) {}

  toJSON() {
    return {
      ...this.result.toJSON(),
      ruleIds: [...this.ruleIds],
      weightsSeq: this.weightsSeq,
      relatedCategories: [...this.relatedCategories],
    };
  }
}
