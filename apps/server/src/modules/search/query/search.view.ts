import type { ArticleRow, CardRow, ReaderRow } from '../search.tables';

// 검색 결과의 응답 모양 (docs/검색.md 13.3 · 13b). 가입한 사람 · 관리자 · 에이전트 · 시험대가 같은 모양을 받는다.
// 사람의 검색에만 글(article) · 남은 횟수(quota)가 실리고, 시험대는 근거를 더 받는다.
// 글 하나(ArticleView) · 남은 횟수 · 내 정보도 여기 둔다: view는 다른 view 파일을 가져오지 못한다 (웹이 import type으로 가져온다)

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
    /** 기록한 검색이면 그 id (출처 링크 /api/search/go/<검색>/<카드>), 시험대 · 기록 없는 검색은 null */
    private readonly queryId: string | null,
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
    private readonly article: SearchArticleView | null,
    private readonly quota: QuotaLeftView | null,
  ) {}

  toJSON() {
    const r = this.reading;
    return {
      queryId: this.queryId,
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
      article: this.article?.toJSON() ?? null,
      quota: this.quota?.toJSON() ?? null,
    };
  }
}

/**
 * 검색에 붙는 글: ready(글) · writing(글 일 id, 2초마다 묻는다) · none(까닭 empty · thin · limit).
 * canRequest: 카드가 모자라(0~2장) 가입한 사람이 요청 글(POST api/search/requests)을 고를 수 있다
 */
export class SearchArticleView {
  constructor(
    private readonly status: 'ready' | 'writing' | 'none',
    private readonly article: ArticleView | null,
    private readonly writeId: string | null = null,
    private readonly reason: 'empty' | 'thin' | 'limit' | null = null,
    private readonly canRequest = false,
  ) {}

  toJSON() {
    return {
      status: this.status,
      article: this.article?.toJSON() ?? null,
      writeId: this.writeId,
      reason: this.reason,
      canRequest: this.canRequest,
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

/** 글에 붙는 카드의 출처 (항목 · 함께 볼 것마다) */
type SourceRow = Pick<
  CardRow,
  'id' | 'title' | 'url' | 'source_name' | 'category' | 'starts_on' | 'ends_on'
>;

/** 글 하나: 본문 + 카드의 출처 */
export class ArticleView {
  constructor(
    private readonly row: Readonly<
      Pick<
        ArticleRow,
        'id' | 'key' | 'category' | 'reading' | 'body' | 'base_article_id' | 'created_at'
      >
    >,
    private readonly sources: readonly SourceRow[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      key: r.key,
      category: r.category,
      reading: r.reading as {
        words?: string[];
        region?: string | null;
        from?: string | null;
        to?: string | null;
      },
      body: r.body as {
        title: string;
        lead: string;
        glance: string[];
        items: { cardId: string; title: string; lines: string[] }[];
        related: string[];
        brief: string[];
      },
      revised: r.base_article_id !== null,
      createdAt: r.created_at.toISOString(),
      sources: this.sources.map((s) => ({
        cardId: s.id,
        title: s.title,
        url: s.url,
        sourceName: s.source_name,
        category: s.category,
        startsOn: s.starts_on,
        endsOn: s.ends_on,
      })),
    };
  }
}

/** 남은 횟수: 무료 · 이번 주 · 다시 차는 때 */
export class QuotaLeftView {
  constructor(
    private readonly freeLeft: number,
    private readonly weekLeft: number,
    private readonly resetsAt: Date,
  ) {}

  toJSON() {
    return {
      freeLeft: this.freeLeft,
      weekLeft: this.weekLeft,
      resetsAt: this.resetsAt.toISOString(),
    };
  }
}

/** 내 정보: 주소 · 가입한 때 · 남은 횟수 */
export class ReaderMeView {
  constructor(
    private readonly reader: Readonly<Pick<ReaderRow, 'email' | 'created_at'>>,
    private readonly quota: QuotaLeftView,
  ) {}

  toJSON() {
    const r = this.reader;
    return {
      reader: { email: r.email ?? '', joinedAt: r.created_at.toISOString() },
      quota: this.quota.toJSON(),
    };
  }
}
