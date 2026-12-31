import { SecretScrubber } from '@moida/secrets';
import { type TrailWhere, WorkTrail } from './ask/work-trail';
import type { PlanStep } from './page/page-plan';
import type { RunEventKind, ScriptSpec, StepSpec } from './script';
import { StepLabel } from './step-label';

// 앱 화면의 "지금" 탭이 보는 것 (docs/허브.md 8d장): 도는 스크립트의 단계 상태와 오늘 끝난 일.
// HubLink가 스크립트를 받고 · 사건을 내고 · Moda의 답을 받을 때마다 알린다. 미리 보기(dryRun)는 손을 대지 않으니 보이지 않는다.
// 오늘 한 일은 이 프로세스의 메모리에만 둔다 (원본은 서버의 스크립트 기록). 창이 열려 있으면 단계마다 화면을 찍는다

export type StepState = 'done' | 'now' | 'next' | 'fail';
export type Outcome = 'done' | 'failed' | 'stopped' | 'declined';

export interface RunView {
  readonly scriptId: string;
  readonly goal: string;
  /** 허락받아 시킨 사람 (O5b). 주인의 일이면 null */
  readonly by: string | null;
  /** 이 컴퓨터의 Moda가 시킨 대화. 서버의 Moda가 시켰으면 null */
  readonly chatId: string | null;
  readonly where: TrailWhere;
  readonly startedAt: string;
  readonly steps: readonly { readonly label: string; readonly state: StepState }[];
  /** 한 번에 이어서 하는 동작들 (docs/허브.md 8n-5장). 쓸 글이 들어 있어 앱 화면에만 보인다 */
  readonly acts: readonly PlanStep[];
  readonly shot: string | null;
}

export interface TodayItem {
  readonly at: string;
  readonly goal: string;
  readonly by: string | null;
  readonly outcome: Outcome;
}

/** HubLink가 스크립트 하나의 삶을 알리는 곳 */
export interface RunObserver {
  /** chat: 이 컴퓨터의 Moda가 시킨 대화 */
  started(
    id: string,
    script: ScriptSpec,
    dryRun: boolean,
    by: string | null,
    chat?: (() => string) | null,
  ): void;
  event(id: string, kind: RunEventKind, data: Readonly<Record<string, unknown>>): void;
  replied(id: string, steps: readonly StepSpec[]): void;
}

interface Track {
  readonly goal: string;
  readonly by: string | null;
  readonly chat: (() => string) | null;
  readonly where: TrailWhere;
  readonly startedAt: string;
  steps: { label: string; state: StepState }[];
  acts: readonly PlanStep[];
  escalatedAt: number | null;
  declined: boolean;
  shot: string | null;
}

export interface RunBoardOptions {
  /** 바뀐 것 (run이면 run, today가 바뀌면 둘 다) */
  readonly changed: (what: 'run' | 'today') => void;
  /** 지금 화면 그림 (Hands.thumb) */
  readonly thumb?: () => Promise<string | null>;
  /** 찍는 사이 (기본 1.5초) */
  readonly shotMs?: number;
}

export class RunBoard implements RunObserver {
  static readonly TODAY_MAX = 20;
  private readonly tracks = new Map<string, Track>();
  private readonly ended: TodayItem[] = [];
  private watching = false;
  private shooting = false;
  private lastShot = 0;
  private readonly scrubber = new SecretScrubber();

  constructor(private readonly options: RunBoardOptions) {}

  /** 지금 도는 것 가운데 마지막에 시작한 것 */
  get run(): RunView | null {
    const last = [...this.tracks].at(-1);
    if (!last) return null;
    const [scriptId, t] = last;
    return {
      scriptId,
      goal: t.goal,
      by: t.by,
      chatId: t.chat?.() ?? null,
      where: t.where,
      startedAt: t.startedAt,
      steps: t.steps.map((s) => ({ ...s })),
      acts: t.acts,
      shot: t.shot,
    };
  }

  get today(): readonly TodayItem[] {
    return [...this.ended];
  }

  /** 앱 화면이 열렸다 · 닫혔다. 열리면 바로 한 장 */
  watch(open: boolean): void {
    this.watching = open;
    if (open) this.snap(true);
  }

  started(
    id: string,
    script: ScriptSpec,
    dryRun: boolean,
    by: string | null = null,
    chat: (() => string) | null = null,
  ): void {
    if (dryRun || this.tracks.has(id)) return;
    this.tracks.set(id, {
      goal: script.goal,
      by,
      chat,
      where: WorkTrail.where(script),
      startedAt: new Date().toISOString(),
      steps: script.steps.map((s) => ({ label: StepLabel.of(s), state: 'next' })),
      acts: [],
      escalatedAt: null,
      declined: false,
      shot: null,
    });
    this.options.changed('run');
  }

  event(id: string, kind: RunEventKind, data: Readonly<Record<string, unknown>>): void {
    const t = this.tracks.get(id);
    if (!t) return;
    const i = typeof data.step === 'number' ? data.step : -1;
    const step = t.steps[i];
    if (kind.startsWith('step.')) t.acts = [];
    if (kind === 'step.start' && step) step.state = 'now';
    if (kind === 'step.done' && step) step.state = 'done';
    if (kind === 'step.fail' && step) {
      step.state = 'fail';
      if (data.code === 'declined') t.declined = true;
    }
    if (kind === 'escalate') t.escalatedAt = i;
    if (kind === 'script.end') {
      const did = data.did as { done?: unknown } | undefined;
      this.end(id, t, did?.done === false ? 'failed' : data.status);
      return;
    }
    // 화면을 보며 하는 일(desktop.do)은 단계 하나가 길다: 턴마다 지금 하는 일로 이름을 바꾼다 (V1)
    if (kind === 'l2.turn' && step && typeof data.say === 'string' && data.say)
      step.label = data.say;
    else if (kind === 'l2.turn' || kind === 'queued' || kind.startsWith('confirm.')) return;
    this.options.changed('run');
    if (kind !== 'step.start') this.snap(false);
  }

  /** 한 번에 이어서 할 동작들과 어디까지 했는지 */
  plan(id: string, acts: readonly PlanStep[]): void {
    const t = this.tracks.get(id);
    if (!t) return;
    t.acts = acts.map((a) => ({ ...a, label: this.scrubber.scrub(a.label) }));
    this.options.changed('run');
  }

  /** Moda의 답: 물은 자리부터 새 단계로 */
  replied(id: string, steps: readonly StepSpec[]): void {
    const t = this.tracks.get(id);
    if (!t || t.escalatedAt === null) return;
    t.steps = [
      ...t.steps.slice(0, t.escalatedAt),
      ...steps.map((s) => ({ label: StepLabel.of(s), state: 'next' as const })),
    ];
    t.escalatedAt = null;
    this.options.changed('run');
  }

  private end(id: string, t: Track, status: unknown): void {
    this.tracks.delete(id);
    const outcome: Outcome = t.declined
      ? 'declined'
      : status === 'done' || status === 'stopped'
        ? status
        : 'failed';
    this.ended.unshift({ at: new Date().toISOString(), goal: t.goal, by: t.by, outcome });
    this.ended.length = Math.min(this.ended.length, RunBoard.TODAY_MAX);
    this.options.changed('today');
    this.options.changed('run');
  }

  /** 창이 열려 있고 도는 것이 있으면 찍는다 (한 번에 하나, shotMs마다 한 번) */
  private snap(force: boolean): void {
    const thumb = this.options.thumb;
    const id = [...this.tracks.keys()].at(-1);
    if (!thumb || !this.watching || !id || this.shooting) return;
    if (!force && Date.now() - this.lastShot < (this.options.shotMs ?? 1500)) return;
    this.shooting = true;
    this.lastShot = Date.now();
    thumb()
      .catch(() => null)
      .then((image) => {
        const t = this.tracks.get(id);
        if (!t || !image) return;
        t.shot = image;
        this.options.changed('run');
      })
      .finally(() => {
        this.shooting = false;
      });
  }
}
