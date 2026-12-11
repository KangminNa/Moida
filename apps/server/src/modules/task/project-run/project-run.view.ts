import type { ProjectRunCheckRow, ProjectRunRow } from '../task.tables';

// 끝까지 모드의 응답 모양 (2026-12-11, 관리자만): 하나 · 목록 · 회차마다 따진 기록

export class ProjectRunView {
  constructor(private readonly row: Readonly<ProjectRunRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      projectId: r.project_id,
      chatId: r.chat_id,
      requestId: r.request_id,
      goal: r.goal,
      done: r.done as { kind: string; ids?: string[]; items?: string[]; name?: string }[],
      budget: r.budget as { hours: number; turns: number },
      status: r.status,
      stopReason: r.stop_reason,
      turns: r.turns,
      bestPassed: r.best_passed,
      stalled: r.stalled,
      version: r.version,
      startedAt: r.started_at.toISOString(),
      endedAt: r.ended_at?.toISOString() ?? null,
    };
  }
}

export class ProjectRunListView {
  constructor(private readonly rows: readonly ProjectRunRow[]) {}

  toJSON() {
    return { items: this.rows.map((r) => new ProjectRunView(r).toJSON()) };
  }
}

/** 하나와 회차마다 서버가 따진 결과 (오래된 것부터) */
export class ProjectRunDetailView {
  constructor(
    private readonly row: Readonly<ProjectRunRow>,
    private readonly checks: readonly ProjectRunCheckRow[],
  ) {}

  toJSON() {
    return {
      ...new ProjectRunView(this.row).toJSON(),
      checks: this.checks.map((c) => ({
        turn: c.turn,
        passed: c.passed,
        results: c.results as { kind: string; ok: boolean; note: string }[],
        createdAt: c.created_at.toISOString(),
      })),
    };
  }
}

/** project_run_propose의 답: 카드를 냈으니 회차를 끝낸다 */
export class RunOfferedView {
  constructor(private readonly criteria: number) {}

  toJSON() {
    return { criteria: this.criteria, next: 'finish_turn' as const };
  }
}
