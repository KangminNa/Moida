import type { ScriptEventRow, ScriptRow } from '../hub.tables';

// 스크립트의 읽기 모양 (Moda의 hub_run · hub_status, 관리자 화면). 웹이 `import type`으로 가져온다.
// result는 표가 아니라 서버 메모리의 끝 결과다 (10분, 화면 · 파일 내용일 수 있어 DB에 쓰지 않는다)

/** 스크립트 하나 */
export class ScriptView {
  constructor(
    private readonly row: Readonly<ScriptRow>,
    private readonly result: unknown,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      hubId: r.hub_id,
      goal: r.goal,
      /** sent · running · escalated(Moda에게 물음, hub_reply로 답) · done · failed · stopped */
      status: r.status,
      /** 미리 보기: 누르지 않고 어디를 누를지만 보였다 */
      dryRun: r.dry_run,
      summary: r.result_summary,
      escalation: r.escalation,
      l2Turns: r.l2_turns,
      l2Ms: r.l2_ms,
      createdAt: r.created_at.toISOString(),
      startedAt: r.started_at?.toISOString() ?? null,
      endedAt: r.ended_at?.toISOString() ?? null,
      result: this.result,
    };
  }
}

/** 스크립트 하나와 그 계획 · 사건 (관리자 화면) */
export class ScriptDetailView {
  constructor(
    private readonly script: ScriptView,
    private readonly row: Readonly<ScriptRow>,
    private readonly events: readonly Readonly<ScriptEventRow>[],
  ) {}

  toJSON() {
    return {
      ...this.script.toJSON(),
      script: this.row.script,
      events: this.events.map((e) => ({
        seq: e.seq,
        kind: e.kind,
        data: e.data,
        at: e.at.toISOString(),
      })),
    };
  }
}

/** 허브의 최근 스크립트 */
export class ScriptListView {
  constructor(private readonly scripts: readonly ScriptView[]) {}

  toJSON() {
    return { scripts: this.scripts.map((s) => s.toJSON()) };
  }
}
