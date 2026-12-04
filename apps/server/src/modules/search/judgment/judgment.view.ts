import type { CardRow, JudgmentRow, QueryRow } from '../search.tables';

// 판정의 응답 모양 (콘솔 › 검색 › 판정, docs/검색.md 13c)

/** 판정할 만한 질문 한 줄 (지난 30일 물은 열쇠) */
export class JudgedKeyLineView {
  constructor(
    private readonly row: Readonly<Pick<QueryRow, 'key' | 'q'>> & {
      readonly searches: number;
      readonly judged: number;
      readonly last_at: Date;
    },
  ) {}

  toJSON() {
    const r = this.row;
    return {
      key: r.key,
      q: r.q,
      searches: r.searches,
      judged: r.judged,
      lastAt: r.last_at.toISOString(),
    };
  }
}

/** 질문 목록 */
export class JudgedKeysView {
  constructor(private readonly lines: readonly JudgedKeyLineView[]) {}

  toJSON() {
    return { items: this.lines.map((l) => l.toJSON()) };
  }
}

/** 질문 하나: 마지막 모집단의 위 카드와 AI · 사람 판정 */
export class JudgedKeyView {
  constructor(
    private readonly key: string,
    private readonly q: string,
    private readonly cards: readonly (Readonly<
      Pick<CardRow, 'id' | 'kind' | 'category' | 'title' | 'line' | 'source_name'>
    > & {
      readonly ai: JudgmentRow['grade'] | null;
      readonly owner: JudgmentRow['grade'] | null;
    })[],
  ) {}

  toJSON() {
    return {
      key: this.key,
      q: this.q,
      cards: this.cards.map((c) => ({
        id: c.id,
        kind: c.kind,
        category: c.category,
        title: c.title,
        line: c.line,
        sourceName: c.source_name,
        ai: c.ai,
        owner: c.owner,
      })),
    };
  }
}

/** 판정을 남긴 결과 */
export class JudgmentsSavedView {
  constructor(private readonly saved: number) {}

  toJSON() {
    return { saved: this.saved };
  }
}
