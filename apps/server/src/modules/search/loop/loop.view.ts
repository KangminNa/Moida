import type { CardRow, LoopRunRow, QueryRow, RuleRow, TrialRow } from '../search.tables';

// 발전 루프의 응답 모양 (docs/검색.md 13c): 콘솔 › 검색 › 성적, 판정 일 · 제안 일의 MCP 도구

/** 루프 일 한 줄 */
export class LoopRunView {
  constructor(
    private readonly row: Readonly<
      Pick<
        LoopRunRow,
        'id' | 'kind' | 'day' | 'status' | 'batch' | 'result' | 'created_at' | 'done_at'
      >
    >,
  ) {}

  toJSON() {
    const r = this.row;
    const batch = Array.isArray(r.batch) ? (r.batch as { cardIds: string[] }[]) : [];
    return {
      id: r.id,
      kind: r.kind,
      day: r.day,
      status: r.status,
      keys: batch.length,
      cards: batch.reduce((sum, b) => sum + b.cardIds.length, 0),
      result: r.result as Record<string, unknown>,
      createdAt: r.created_at.toISOString(),
      doneAt: r.done_at?.toISOString() ?? null,
    };
  }
}

/** 성적판: 지난 7일 지표 · 루프 일 */
export class LoopBoardView {
  constructor(
    private readonly metrics: {
      searches: number;
      empty: number;
      judgedKeys: number;
      ndcg: number | null;
      unjudged: number;
    },
    private readonly runs: readonly LoopRunView[],
  ) {}

  toJSON() {
    return { metrics: { ...this.metrics }, runs: this.runs.map((r) => r.toJSON()) };
  }
}

/** 판정 일이 보는 카드 (주소 없음) */
type JudgeCardRow = Pick<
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
  | 'source_name'
>;

/** 판정 일의 표본 (MCP search_judge_batch) */
export class JudgeBatchView {
  constructor(
    private readonly runId: string,
    private readonly lines: readonly {
      key: string;
      q: string;
      cards: readonly Readonly<JudgeCardRow>[];
    }[],
  ) {}

  toJSON() {
    return {
      runId: this.runId,
      grades: { 2: '질문에 꼭 맞음', 1: '조금 맞음', 0: '맞지 않음' },
      queries: this.lines.map((l) => ({
        key: l.key,
        q: l.q,
        cards: l.cards.map((c) => ({
          id: c.id,
          kind: c.kind,
          category: c.category,
          title: c.title,
          line: c.line,
          facts: c.facts as Record<string, unknown>,
          region: c.region,
          startsOn: c.starts_on,
          endsOn: c.ends_on,
          sourceName: c.source_name,
        })),
      })),
    };
  }
}

/** 제안 일의 재료 (MCP search_tune_batch) */
export class TuneBatchView {
  constructor(
    private readonly runId: string,
    private readonly empty: readonly (Pick<QueryRow, 'q' | 'key'> & { searches: number })[],
    private readonly weak: readonly {
      q: string;
      key: string;
      ndcg: number;
      cards: readonly { id: string; title: string; category: string; grade: number | null }[];
    }[],
    private readonly rules: readonly Readonly<
      Pick<RuleRow, 'id' | 'kind' | 'term' | 'value' | 'created_by' | 'helpful' | 'harmful'>
    >[],
    private readonly weights: Readonly<Record<string, number>>,
    private readonly trials: readonly Readonly<Pick<TrialRow, 'why' | 'status' | 'created_at'>>[],
  ) {}

  toJSON() {
    return {
      runId: this.runId,
      empty: this.empty.map((e) => ({ q: e.q, key: e.key, searches: e.searches })),
      weak: this.weak.map((w) => ({ ...w, cards: w.cards.map((c) => ({ ...c })) })),
      rules: this.rules.map((r) => ({
        id: r.id,
        kind: r.kind,
        term: r.term,
        value: r.value as Record<string, unknown>,
        createdBy: r.created_by,
        helpful: r.helpful,
        harmful: r.harmful,
      })),
      weights: { ...this.weights },
      recentTrials: this.trials.map((t) => ({
        why: t.why,
        status: t.status,
        createdAt: t.created_at.toISOString(),
      })),
    };
  }
}
