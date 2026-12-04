// 검색 지표 (docs/검색.md 6.3 · 13c, 서버가 계산, AI 없음). 상태 없음.
//   nDCG@10    위 10장에 관련 높은 카드가 위에 있는가. 판정한 카드만 이득이 있고 판정 없는 카드는 0 (따로 센다)
//   recall@30  골든 질문의 꼭 나와야 할 카드가 위 30장에 든 몫
//   빈 결과    모집단이 빈 질문
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 계산 한 곳. 견주기 · 성적판 · 도움 세기가 쓴다
export class SearchMetrics {
  static readonly AT = 10;
  static readonly RECALL_AT = 30;
  /** 이만큼 넘게 떨어지면 나빠진 질문 */
  static readonly WORSE = 0.05;

  /**
   * 찾은 카드 순서 + 그 질문의 판정(카드 → 0 · 1 · 2) → nDCG@10.
   * 판정한 카드 가운데 2 · 1이 하나도 없으면 null (견줄 수 없는 질문)
   */
  static ndcg(ids: readonly string[], grades: ReadonlyMap<string, number>): number | null {
    const gain = (g: number) => 2 ** g - 1;
    const ideal = [...grades.values()]
      .sort((a, b) => b - a)
      .slice(0, SearchMetrics.AT)
      .reduce((sum, g, i) => sum + gain(g) / Math.log2(i + 2), 0);
    if (ideal === 0) return null;
    const got = ids
      .slice(0, SearchMetrics.AT)
      .reduce((sum, id, i) => sum + gain(grades.get(id) ?? 0) / Math.log2(i + 2), 0);
    return SearchMetrics.round(got / ideal);
  }

  /** 위 10장 가운데 판정이 없는 카드 수 (다음 판정 일이 먼저 본다) */
  static unjudged(ids: readonly string[], grades: ReadonlyMap<string, number>): number {
    return ids.slice(0, SearchMetrics.AT).filter((id) => !grades.has(id)).length;
  }

  /** 골든 질문: 꼭 나와야 할 카드가 위 30장에 든 몫, 나오면 안 될 카드가 위 10장에 든 수 */
  static golden(
    ids: readonly string[],
    must: readonly string[],
    mustNot: readonly string[],
  ): { recall: number; bad: number } {
    const top = new Set(ids.slice(0, SearchMetrics.RECALL_AT));
    const first = new Set(ids.slice(0, SearchMetrics.AT));
    const found = must.filter((id) => top.has(id)).length;
    return {
      recall: must.length === 0 ? 1 : SearchMetrics.round(found / must.length),
      bad: mustNot.filter((id) => first.has(id)).length,
    };
  }

  /** 수들의 평균 (없으면 null) */
  static mean(values: readonly (number | null)[]): number | null {
    const known = values.filter((v): v is number => v !== null);
    return known.length === 0
      ? null
      : SearchMetrics.round(known.reduce((a, b) => a + b, 0) / known.length);
  }

  /** 몫 (분모가 0이면 0) */
  static rate(part: number, whole: number): number {
    return whole === 0 ? 0 : SearchMetrics.round(part / whole);
  }

  static round(value: number): number {
    return Math.round(value * 1000) / 1000;
  }
}
