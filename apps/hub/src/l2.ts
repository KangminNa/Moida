import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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

/** claude CLI 하나를 띄워 두고 턴마다 한 줄 */
export class ClaudeL2 implements L2 {
  static readonly STEPS_MAX = 6;
  private static readonly PROMPT = ClaudeL2.prompt();
  private child: ChildProcessWithoutNullStreams | null = null;
  private waiting: ((text: string | null) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly model: string,
    private readonly command = 'claude',
    private readonly onState: (ready: boolean) => void = () => {},
  ) {}

  get ready(): boolean {
    return this.child !== null;
  }

  /** 지시문: 빌드한 앱은 dist/l2-prompt.md, 저장소에서는 skills의 원본. 틀 표시 앞의 설명은 뺀다 */
  static prompt(): string {
    const built = join(__dirname, '..', 'l2-prompt.md');
    const source = join(__dirname, '../../../skills/moida-runner/references/prompts-hub-l2.md');
    const text = readFileSync(existsSync(built) ? built : source, 'utf8');
    const mark = '<!-- hub-l2 -->';
    return text.includes(mark) ? text.slice(text.indexOf(mark) + mark.length).trim() : text;
  }

  start(): void {
    if (this.child) return;
    const child = spawn(
      this.command,
      [
        '-p',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--verbose',
        '--model',
        this.model,
        '--no-session-persistence',
        '--system-prompt',
        ClaudeL2.PROMPT,
        '--tools',
        '',
      ],
      { stdio: ['pipe', 'pipe', 'pipe'] },
    );
    this.child = child;
    createInterface({ input: child.stdout }).on('line', (line) => this.line(line));
    child.stderr.resume();
    child.on('exit', () => {
      this.child = null;
      this.waiting?.(null);
      this.waiting = null;
      this.onState(false);
    });
    child.on('error', () => child.emit('exit'));
    this.onState(true);
  }

  stop(): void {
    this.child?.kill();
  }

  /** 한 턴씩 차례로 (모델 하나에 두 물음을 겹치지 않는다) */
  next(ask: L2Ask, signal: AbortSignal): Promise<L2Answer> {
    const turn = this.queue.then(() => this.turn(ask, signal));
    this.queue = turn.catch(() => {});
    return turn;
  }

  private async turn(ask: L2Ask, signal: AbortSignal): Promise<L2Answer> {
    const child = this.child;
    if (!child) return { steps: [], done: false, stuck: 'L2가 꺼져 있어요' };
    const text = await new Promise<string | null>((resolve) => {
      this.waiting = resolve;
      signal.addEventListener('abort', () => resolve(null), { once: true });
      const content = JSON.stringify(ask);
      child.stdin.write(
        `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`,
      );
    });
    this.waiting = null;
    if (text === null) return { steps: [], done: false, stuck: 'L2가 답하지 못했어요' };
    return readAnswer(text);
  }

  /** stream-json의 한 줄: 턴 끝(result)의 글만 쓴다 */
  private line(line: string): void {
    let msg: { type?: unknown; result?: unknown; is_error?: unknown };
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.type !== 'result') return;
    const text = typeof msg.result === 'string' && msg.is_error !== true ? msg.result : null;
    this.waiting?.(text);
    this.waiting = null;
  }
}
