import type { RuleRow, TrialRow } from '../search.tables';

// 견주기의 응답 모양 (콘솔 › 검색 › 성적, docs/검색.md 13c)

/** 견주기 하나: 바뀌는 규칙 · 가중치, 견주기 결과(compare), 시범 신호(pilot) */
export class TrialView {
  constructor(
    private readonly row: Readonly<TrialRow>,
    /** 내릴 규칙의 종류 · 낱말 (목록 · 하나에서. 쓰기의 응답은 비어 있고 retireRuleIds만) */
    private readonly retired: readonly Readonly<
      Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>
    >[],
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      status: r.status,
      why: r.why,
      createdBy: r.created_by,
      skipPilot: r.skip_pilot,
      addRules: (Array.isArray(r.add_rules) ? r.add_rules : []) as {
        kind: string;
        term: string;
        value: Record<string, unknown>;
      }[],
      retireRuleIds: [...r.retire_rule_ids],
      retireRules: this.retired.map((x) => ({
        id: x.id,
        kind: x.kind,
        term: x.term,
        createdBy: x.created_by,
      })),
      weights: r.weights as Record<string, number> | null,
      compare: r.compare as {
        now: { ndcg: number | null; recall: number | null; empty: number };
        new: { ndcg: number | null; recall: number | null; empty: number };
        worse: string[];
        unjudged: number;
        passed: boolean;
        at: string;
      } | null,
      pilot: r.pilot as {
        startedAt: string;
        now?: { searches: number; empty: number; clicked: number };
        pilot?: { searches: number; empty: number; clicked: number };
        verdict?: 'won' | 'lost' | 'thin';
        endedAt?: string;
      } | null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
    };
  }
}

/** 견주기 목록 (최근 것부터) */
export class TrialListView {
  constructor(private readonly items: readonly TrialView[]) {}

  toJSON() {
    return { items: this.items.map((t) => t.toJSON()) };
  }
}
