import type { RuleRow, WeightRow } from '../search.tables';

// 규칙 · 가중치 판의 응답 모양 (콘솔 › 검색 › 규칙, docs/검색.md 13.3)

/** 규칙 한 줄 */
export class RuleView {
  constructor(private readonly row: Readonly<RuleRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      term: r.term,
      value: r.value as Record<string, unknown>,
      status: r.status,
      createdBy: r.created_by,
      taskId: r.task_id,
      helpful: r.helpful,
      harmful: r.harmful,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 규칙 목록 (최근 것부터) */
export class RuleListView {
  constructor(private readonly rows: readonly Readonly<RuleRow>[]) {}

  toJSON() {
    return { items: this.rows.map((r) => new RuleView(r).toJSON()) };
  }
}

/** 가중치 판 하나 */
export class WeightsView {
  constructor(private readonly row: Readonly<WeightRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      seq: r.seq,
      values: r.values as Record<string, number>,
      createdBy: r.created_by,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 가중치: 지금 쓰는 값(빠진 칸은 기본 판) · 판 목록 (최근 것부터) */
export class WeightsListView {
  constructor(
    private readonly current: { seq: number; values: Readonly<Record<string, number>> },
    private readonly rows: readonly Readonly<WeightRow>[],
  ) {}

  toJSON() {
    return {
      current: { seq: this.current.seq, values: { ...this.current.values } },
      items: this.rows.map((r) => new WeightsView(r).toJSON()),
    };
  }
}
