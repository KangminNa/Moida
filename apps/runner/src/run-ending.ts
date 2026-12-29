import { ProgressState, type RunResult } from './progress';

/** 실행을 어떻게 끝낼지. 서버에 보낼 것이 없으면 note만 남긴다 (JobRun과 칸의 단계가 정한다) */
export class RunEnding {
  private static readonly CANCELLED = '관리자가 취소했어요';
  private static readonly WAITING = '결재나 하위 작업을 기다려요';
  private static readonly OVER = '다른 실행이 이 일을 맡았어요';

  private constructor(
    readonly note: string,
    /** release_job의 이유 */
    readonly releaseReason: string | null,
    /** submit_result */
    readonly result: RunResult | null,
  ) {}

  /** 서버의 답(report_progress)으로 끝낼지. 계속해도 되면 null */
  static of(state: ProgressState): RunEnding | null {
    if (state.cancelled) return RunEnding.quiet(RunEnding.CANCELLED);
    if (state.over) return RunEnding.over();
    if (state.status === ProgressState.WAITING) return RunEnding.waiting();
    if (!state.mine) return RunEnding.quiet(`이미 ${state.status} 상태예요`);
    return state.paused ? RunEnding.release('에이전트가 멈췄어요') : null;
  }

  static quiet(note: string): RunEnding {
    return new RunEnding(note, null, null);
  }

  /** 승인이나 하위 작업을 기다리게 되어 끈다 */
  static waiting(): RunEnding {
    return RunEnding.quiet(RunEnding.WAITING);
  }

  get waits(): boolean {
    return this.note === RunEnding.WAITING;
  }

  /** 관리자가 멈춰서 껐다. 멈추고 바꾼 회차면 다음 실행이 이 세션을 잇는다 (RunRecorder) */
  get cancelled(): boolean {
    return this.note === RunEnding.CANCELLED;
  }

  /** 이 실행의 몫이 끝났다: 일이 대기열로 돌아갔거나 다른 실행이 맡았다. 아무것도 알리지 않는다 */
  static over(): RunEnding {
    return RunEnding.quiet(RunEnding.OVER);
  }

  get over(): boolean {
    return this.note === RunEnding.OVER;
  }

  static release(reason: string): RunEnding {
    return new RunEnding(reason, reason, null);
  }

  static submit(note: string, result: RunResult): RunEnding {
    return new RunEnding(note, null, result);
  }

  /** 잘 끝나 결과를 낼 끝인가 */
  get succeeded(): boolean {
    return this.result?.status === 'done';
  }
}
