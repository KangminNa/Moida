import type { AppNoteOs, ScriptEventRow, ScriptRow } from '../hub.tables';

// 스크립트의 읽기 모양 (Moda의 hub_run · hub_status, 관리자 화면). 웹이 `import type`으로 가져온다.
// result는 표가 아니라 서버 메모리의 끝 결과다 (10분, 화면 · 파일 내용일 수 있어 DB에 쓰지 않는다).
// 끝 결과의 그림(outputs[].image, H4e)은 글에서 빼 "[그림 n]"으로 두고 MCP 그림으로 붙인다 (images)

/** 화면 일을 못 끝낸 까닭 (D1c-1). 앱의 Why와 같다 */
export type ScriptWhy =
  | 'not_found'
  | 'no_change'
  | 'loading'
  | 'loop'
  | 'gave_up'
  | 'timeout'
  | 'blocked'
  | 'no_answer';

/** 화면을 보며 한 일의 결과 (D1c-1, script.end의 did). 친 글 · 받는 사람 · 모델의 말은 없다 */
export interface ScriptDid {
  readonly done: boolean;
  readonly why?: ScriptWhy;
  readonly app?: string;
  readonly site?: string;
  readonly turns: number;
  readonly ms: number;
  readonly model?: string;
  /** Chrome 직접 연결로 다 함(page) · 하다가 화면을 보는 길로 바꿈(both). 없으면 처음부터 화면 (8n장) */
  readonly way?: 'page' | 'both';
  /** 누른 수 · 접근성 이름이 있던 것 · 배운 순서로 누른 것 (D1c-2) */
  readonly pressed?: number;
  readonly named?: number;
  readonly routine?: number;
  readonly steps?: { readonly done: number; readonly total: number };
}

/** 스크립트와 그 끝 사건의 결과 */
export type ScriptLine = ScriptRow & { readonly did: ScriptDid | null };

/** 스크립트 하나 */
export class ScriptView {
  constructor(
    private readonly row: Readonly<ScriptLine>,
    private readonly result: unknown,
  ) {}

  /** Moda가 도구로 받는 모양: 끝 결과까지 */
  toJSON() {
    return { ...this.summary(), result: ScriptView.pictures(this.result).text };
  }

  /** 웹이 받는 모양. 끝 결과(화면 글 · 파일 내용 · 명령의 출력일 수 있다)는 싣지 않는다 */
  summary() {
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
      /** 화면을 보며 한 일의 결과. done이 false면 status가 done이어도 못 끝낸 것 (옛 앱 · 다른 스크립트는 null) */
      did: r.did,
      escalation: r.escalation,
      /** 지금 기다리는 것 (H3c): { for: 'queue', ahead }(앞 스크립트가 끝나기를) · { for: 'confirm', step, what, until }(그 컴퓨터 앞의 사람이 확인하기를). 없으면 null */
      waiting: r.waiting,
      l2Turns: r.l2_turns,
      l2Ms: r.l2_ms,
      createdAt: r.created_at.toISOString(),
      startedAt: r.started_at?.toISOString() ?? null,
      endedAt: r.ended_at?.toISOString() ?? null,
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

/** 스크립트 하나와 그 사건 (관리자 화면). 쓴 글자가 든 스크립트 원문은 싣지 않는다 */
export class ScriptDetailView {
  constructor(
    private readonly script: ScriptView,
    private readonly events: readonly Readonly<ScriptEventRow>[],
    /** 사람이 읽는 단계 줄과 처음 쓴 단계 수 (ScriptSteps가 사건에서 만든다) */
    private readonly steps: {
      readonly lines: readonly { label: string; state: 'run' | 'done' | 'fail' }[];
      readonly planned: number;
    },
  ) {}

  toJSON() {
    return {
      ...this.script.summary(),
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
    return { scripts: this.scripts.map((s) => s.summary()) };
  }
}

// 앱 · 사이트마다 화면 일을 얼마나 해냈는가 (D1c-1 2026-12-24, docs/허브.md 5m장)

/** 앱 · 사이트 × 까닭(해냈으면 null) 하나의 셈 */
export interface OutcomeCount {
  readonly os: AppNoteOs;
  readonly app: string;
  readonly site: string;
  readonly why: ScriptWhy | null;
  readonly runs: number;
  readonly turns: number;
  readonly ms: number;
  readonly pressed: number;
  readonly named: number;
  /** 배운 순서로 누른 일의 수와 그 평균 (D1c-2) */
  readonly routine_runs: number;
  readonly routine_ms: number | null;
  /** 배운 순서 없이 한 일의 평균 */
  readonly plain_ms: number | null;
}

/** 못 끝낸 일 하나 (앱 · 사이트마다 최근 것부터) */
export interface OutcomeFail {
  readonly os: AppNoteOs;
  readonly app: string;
  readonly site: string;
  readonly why: ScriptWhy;
  readonly id: string;
  readonly goal: string;
  readonly task_id: string | null;
  readonly created_at: Date;
}

type Spot = Pick<OutcomeCount, 'os' | 'app' | 'site'>;

export class AppOutcomeListView {
  constructor(
    private readonly days: number,
    private readonly counts: readonly OutcomeCount[],
    private readonly fails: readonly OutcomeFail[],
    private readonly outdated: readonly string[],
  ) {}

  toJSON() {
    const key = (s: Spot) => `${s.site || s.app} ${s.os}`;
    const spots = new Map(this.counts.map((c) => [key(c), c]));
    return {
      days: this.days,
      /** 결과를 보내지 않는 옛 앱을 쓰는 컴퓨터 이름 */
      outdated: this.outdated,
      outcomes: [...spots].map(([k, spot]) => {
        const mine = this.counts.filter((c) => key(c) === k);
        const done = mine.find((c) => c.why === null);
        return {
          os: spot.os || null,
          app: spot.app || null,
          site: spot.site || null,
          runs: mine.reduce((sum, c) => sum + c.runs, 0),
          done: done?.runs ?? 0,
          /** 해낸 일의 평균 (없으면 null) */
          turns: done ? done.turns : null,
          ms: done ? done.ms : null,
          /** 누른 곳에 이름이 있던 비율 0~1 (누른 적이 없으면 null). 낮으면 순서를 배울 수 없는 앱이다 (D1c-2) */
          named: AppOutcomeListView.named(mine),
          /** 배운 순서로 해낸 일 (없으면 null). plainMs는 순서 없이 해낸 일의 평균 */
          routine: done?.routine_runs
            ? { runs: done.routine_runs, ms: done.routine_ms, plainMs: done.plain_ms }
            : null,
          why: mine
            .flatMap((c) => (c.why === null ? [] : [{ code: c.why, count: c.runs }]))
            .sort((a, b) => b.count - a.count),
          fails: this.fails
            .filter((f) => key(f) === k)
            .map((f) => ({
              id: f.id,
              goal: f.goal,
              taskId: f.task_id,
              why: f.why,
              at: f.created_at.toISOString(),
            })),
        };
      }),
    };
  }

  private static named(counts: readonly OutcomeCount[]): number | null {
    const pressed = counts.reduce((sum, c) => sum + c.pressed, 0);
    const named = counts.reduce((sum, c) => sum + c.named, 0);
    return pressed > 0 ? Math.round((named / pressed) * 100) / 100 : null;
  }
}
