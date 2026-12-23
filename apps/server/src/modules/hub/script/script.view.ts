import type { ScriptEventRow, ScriptRow } from '../hub.tables';

// 스크립트의 읽기 모양 (Moda의 hub_run · hub_status, 관리자 화면). 웹이 `import type`으로 가져온다.
// result는 표가 아니라 서버 메모리의 끝 결과다 (10분, 화면 · 파일 내용일 수 있어 DB에 쓰지 않는다).
// 끝 결과의 그림(outputs[].image, H4e)은 글에서 빼 "[그림 n]"으로 두고 MCP 그림으로 붙인다 (images)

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
      /** 명령 책의 명령을 펼친 스크립트면 그 이름 · 판 (T8) */
      command:
        r.command_name === null ? null : { name: r.command_name, revision: r.command_revision },
      /** server(Moda가 hub_*로 서버를 거쳐) · local(앱 안의 Moda가 앱의 로컬 MCP pc_*로 바로, M3) */
      origin: r.origin,
      /** 컴퓨터의 주인이 아닌 사람이 허락받아 시켰으면 그 사람 (O5b, personId가 null이면 관리자) */
      guest: r.guest ? { personId: r.asked_by } : null,
      summary: r.result_summary,
      escalation: r.escalation,
      /** 지금 기다리는 것 (H3c): { for: 'queue', ahead }(앞 스크립트가 끝나기를) · { for: 'confirm', step, what, until }(그 컴퓨터 앞의 사람이 확인하기를). 없으면 null */
      waiting: r.waiting,
      l2Turns: r.l2_turns,
      l2Ms: r.l2_ms,
      createdAt: r.created_at.toISOString(),
      startedAt: r.started_at?.toISOString() ?? null,
      endedAt: r.ended_at?.toISOString() ?? null,
      result: ScriptView.pictures(this.result).text,
    };
  }

  /** 끝 결과의 그림 (MCP가 글 뒤에 image로 붙인다) */
  images(): { data: string; mimeType: string }[] {
    return ScriptView.pictures(this.result).images;
  }

  /** outputs[]의 { type: 'image/…', image: base64 }를 그림으로 떼어 낸다 */
  private static pictures(result: unknown): {
    text: unknown;
    images: { data: string; mimeType: string }[];
  } {
    const images: { data: string; mimeType: string }[] = [];
    const outputs = (result as { outputs?: unknown } | null)?.outputs;
    if (!Array.isArray(outputs)) return { text: result, images };
    const text = outputs.map((o) => {
      const out = o as Record<string, unknown> | null;
      if (typeof out?.image !== 'string' || typeof out.type !== 'string') return o;
      if (!out.type.startsWith('image/')) return o;
      images.push({ data: out.image, mimeType: out.type });
      return { ...out, image: `[그림 ${images.length}]` };
    });
    return { text: { ...(result as object), outputs: text }, images };
  }
}

/** 스크립트 하나와 그 계획 · 사건 (관리자 화면) */
export class ScriptDetailView {
  constructor(
    private readonly script: ScriptView,
    private readonly row: Readonly<ScriptRow>,
    private readonly events: readonly Readonly<ScriptEventRow>[],
    /** 사람이 읽는 단계 줄과 처음 쓴 단계 수 (ScriptSteps가 사건에서 만든다) */
    private readonly steps: {
      readonly lines: readonly { label: string; state: 'run' | 'done' | 'fail' }[];
      readonly planned: number;
    },
  ) {}

  toJSON() {
    return {
      ...this.script.toJSON(),
      script: this.row.script,
      /** 사람이 읽는 단계 (허브의 StepLabel, H1d). 쓴 글자 · 고른 값은 처음부터 싣지 않는다 */
      steps: this.steps.lines,
      /** Moda가 처음 쓴 단계 수 (남은 단계 셈) */
      planned: this.steps.planned,
      events: this.events.map((e) => ({
        seq: e.seq,
        kind: e.kind,
        data: e.data,
        at: e.at.toISOString(),
      })),
    };
  }

  /**
   * 사건에서 단계 줄을 만든다. step.start가 한 줄을 열고 같은 번호의 done · fail이 닫는다.
   * Moda의 답(reply) 뒤로는 번호가 다시 0부터라 새 줄로 이어 쓴다. 스크립트가 끝났는데 열린 줄은 끝 상태를 따른다
   */
}

/** 허브의 최근 스크립트 */
export class ScriptListView {
  constructor(private readonly scripts: readonly ScriptView[]) {}

  toJSON() {
    return { scripts: this.scripts.map((s) => s.toJSON()) };
  }
}
