import { ClaudeTalk } from './claude-talk';
import type { Hand } from './permits';

// L2: 허브의 빠른 모델 (docs/허브.md 1장). 늘 떠 있는 `claude -p --input-format stream-json` 하나로
// 프로세스를 띄우는 비용 없이 턴마다 메시지 한 줄을 보낸다. 도구는 없다 (--tools ''): 답은 다음 명령 줄(JSON)뿐이고
// 실행 · 권한 · 확인은 core가 한다. Moda의 계획 안에서 막힌 한 단계만 푼다. 목표가 바뀌어야 하면 stuck으로 돌려 Moda에게 묻는다

export interface ExactStep {
  readonly hand: Hand;
  readonly verb: string;
  readonly args?: Readonly<Record<string, unknown>>;
}

export interface L2Ask {
  readonly goal: string;
  /** 풀 단계: intent의 글, 또는 실패한 exact 단계의 설명 */
  readonly task: string;
  /** 지금 화면 요약 (Hands.glance) */
  readonly screen: string;
  /** 쓸 수 있는 동작 (손.동작 (모드)) */
  readonly verbs: readonly string[];
  /** 이 단계에서 이미 해 본 것 */
  readonly tried: readonly string[];
}

export interface L2Answer {
  /** 이어 할 명령 (한 턴 6개까지, Freefall) */
  readonly steps: readonly ExactStep[];
  /** 이 단계가 끝났다 */
  readonly done: boolean;
  /** 풀 수 없다: Moda에게 물을 까닭 */
  readonly stuck: string | null;
}

export interface L2 {
  readonly ready: boolean;
  readonly model: string | null;
  next(ask: L2Ask, signal: AbortSignal): Promise<L2Answer>;
}

/** L2가 없는 허브 (exact 단계만) */
export const NO_L2: L2 = {
  ready: false,
  model: null,
  next: async () => ({ steps: [], done: false, stuck: 'L2가 없어요' }),
};

/** 모델의 답 글을 명령으로 읽는다. 모양이 틀리면 stuck (지어내지 않는다) */
export function readAnswer(text: string): L2Answer {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    const raw = JSON.parse(body) as { steps?: unknown; done?: unknown; stuck?: unknown };
    const steps = Array.isArray(raw.steps) ? raw.steps.slice(0, ClaudeL2.STEPS_MAX) : [];
    const ok = steps.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        typeof (s as ExactStep).hand === 'string' &&
        typeof (s as ExactStep).verb === 'string',
    );
    if (!ok) return { steps: [], done: false, stuck: 'L2의 명령 모양이 틀렸어요' };
    return {
      steps: steps as ExactStep[],
      done: raw.done === true,
      stuck: typeof raw.stuck === 'string' && raw.stuck !== '' ? raw.stuck.slice(0, 500) : null,
    };
  } catch {
    return { steps: [], done: false, stuck: 'L2의 답을 읽지 못했어요' };
  }
}

/** claude CLI 하나를 띄워 두고 턴마다 한 줄 (claude-talk.ts) */
export class ClaudeL2 implements L2 {
  static readonly STEPS_MAX = 6;
  private talk: ClaudeTalk | null = null;

  constructor(
    readonly model: string,
    private readonly command = 'claude',
    private readonly onState: (ready: boolean) => void = () => {},
    private readonly env: () => NodeJS.ProcessEnv = () => ({}),
  ) {}

  get ready(): boolean {
    return this.talk?.alive === true;
  }

  start(): void {
    if (this.ready) return;
    this.talk = new ClaudeTalk(
      this.model,
      ClaudeTalk.prompt('l2-prompt.md', 'prompts-hub-l2.md', 'hub-l2'),
      { command: this.command, onExit: () => this.onState(false), env: this.env() },
    );
    this.onState(true);
  }

  stop(): void {
    this.talk?.close();
    this.talk = null;
  }

  async next(ask: L2Ask, signal: AbortSignal): Promise<L2Answer> {
    if (!this.talk || !this.ready) return { steps: [], done: false, stuck: 'L2가 꺼져 있어요' };
    const text = await this.talk.ask(JSON.stringify(ask), signal);
    if (text === null) return { steps: [], done: false, stuck: 'L2가 답하지 못했어요' };
    return readAnswer(text);
  }
}
