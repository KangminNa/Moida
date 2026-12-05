import type { ReviewRow } from '../workshop.tables';

// 검토의 응답 모양 (docs/작업장.md 14.6): 버전마다 붙고, 검토 에이전트의 판정 도구가 돌려받는다

/** 검토 하나 */
export class ReviewView {
  constructor(
    private readonly row: Readonly<
      Pick<ReviewRow, 'id' | 'state' | 'verdict' | 'summary' | 'skip_reason' | 'ended_at'>
    >,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      state: r.state,
      verdict: r.verdict,
      summary: r.summary,
      skipReason: r.skip_reason,
      endedAt: r.ended_at?.toISOString() ?? null,
    };
  }
}
