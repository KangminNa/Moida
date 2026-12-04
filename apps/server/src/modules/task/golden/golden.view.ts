import type { GoldenTaskKind, GoldenTaskRow } from '../task.tables';

// 골든 과제의 응답 모양 (Moda 2 S4a). 콘솔(camelCase)과 능력 task_golden_propose의 답이 같은 줄을 본다

/** 과제 하나의 마지막 묶음 결과: k번 가운데 채점된 수 · 통과 수 */
type LastRun = { batch: string; runs: number; scored: number; passed: number };

/** 골든 과제 한 줄 */
export class GoldenTaskView {
  constructor(
    private readonly row: Readonly<GoldenTaskRow>,
    private readonly last: LastRun | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      title: r.title,
      instruction: r.instruction.slice(0, 500),
      criteria: r.criteria,
      kind: r.kind,
      status: r.status,
      note: r.note,
      sourceTaskId: r.source_task_id,
      agentId: r.agent_id,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
      last: this.last,
    };
  }
}

/** 유형 하나의 성적 (P6): 고른 수와 최근 묶음마다 그 유형 과제만의 pass^k */
type KindScore = {
  kind: GoldenTaskKind;
  active: number;
  batches: readonly { batch: string; at: string; passK: number | null }[];
};

/** 콘솔의 골든 과제: 과제들, 최근 묶음마다 pass^k, 유형별 성적 */
export class GoldenListView {
  constructor(
    private readonly goldens: readonly GoldenTaskView[],
    private readonly batches: readonly {
      batch: string;
      at: string;
      passK: number | null;
      goldens: number;
    }[],
    private readonly kinds: readonly KindScore[],
    private readonly k: number,
    private readonly activePerKind: number,
  ) {}

  toJSON() {
    return {
      k: this.k,
      activePerKind: this.activePerKind,
      goldens: this.goldens.map((g) => g.toJSON()),
      batches: this.batches.map((b) => ({ ...b })),
      kinds: this.kinds.map((x) => ({
        kind: x.kind,
        active: x.active,
        batches: x.batches.map((b) => ({ ...b })),
      })),
    };
  }
}

/** 묶음을 열었다: 이름과 만든 일 수 */
export class GoldenBatchView {
  constructor(
    private readonly batch: string,
    private readonly tasks: number,
  ) {}

  toJSON() {
    return { batch: this.batch, tasks: this.tasks };
  }
}
