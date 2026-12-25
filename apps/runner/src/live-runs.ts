import { pause } from './backoff';
import { RunStop } from './run-stop';

// 이 러너가 지금 하는 실행들 (작업 id마다 하나). 같은 일이 다시 오면 (승인이 바로 나 깨어난 일, 컴퓨터가 잠든 사이 임대가 끝난 일)
// 앞 실행을 멈추고 그 끝을 기다린 뒤 새 실행을 시작한다: 두 AI가 한 일을 함께 하지 않고, 앞 실행이 남긴 CLI 세션을 이어 갈 수 있다
export class LiveRuns {
  /** 앞 실행이 끝나기를 기다리는 시간. 넘으면 그대로 시작한다 (서버는 앞 실행의 것을 이미 받지 않는다) */
  private static readonly WAIT_MS = 20_000;
  private readonly runs = new Map<string, { stop: RunStop; ended: Promise<void> }>();

  constructor(
    private readonly runner: AbortSignal,
    private readonly waitMs = LiveRuns.WAIT_MS,
  ) {}

  /** 일 하나를 맡는다. work가 받는 stop이 울리면 그 실행은 그만둔다 */
  async take(taskId: string, work: (stop: RunStop) => Promise<void>): Promise<void> {
    const before = this.runs.get(taskId);
    before?.stop.replace();
    const stop = new RunStop(this.runner);
    const done = this.after(before?.ended, stop, work);
    const mine = { stop, ended: done.catch(() => {}) };
    this.runs.set(taskId, mine);
    try {
      await done;
    } finally {
      if (this.runs.get(taskId) === mine) this.runs.delete(taskId);
    }
  }

  private async after(
    before: Promise<void> | undefined,
    stop: RunStop,
    work: (stop: RunStop) => Promise<void>,
  ): Promise<void> {
    if (before) {
      const over = new AbortController();
      void before.finally(() => over.abort());
      await pause(this.waitMs, AbortSignal.any([this.runner, over.signal]));
    }
    // 기다리는 사이 또 다시 빌렸다: 시작하지 않은 채 물러난다
    if (!stop.replaced) await work(stop);
  }
}
