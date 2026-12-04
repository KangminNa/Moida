import type { GoldenRow } from '../search.tables';

// 골든 질문의 응답 모양 (콘솔 › 검색 › 판정, docs/검색.md 13c)

/** 골든 질문 하나 (쉼: 꼭 나올 카드가 모두 만료 · 바뀜) */
export class GoldenView {
  constructor(
    private readonly row: Readonly<GoldenRow>,
    private readonly resting: boolean,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      q: r.q,
      must: [...r.must],
      mustNot: [...r.must_not],
      status: r.status,
      resting: this.resting,
      createdBy: r.created_by,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 골든 질문 목록 (상한과 함께) */
export class GoldenListView {
  constructor(
    private readonly items: readonly GoldenView[],
    private readonly activeMax: number,
  ) {}

  toJSON() {
    return { items: this.items.map((g) => g.toJSON()), activeMax: this.activeMax };
  }
}
