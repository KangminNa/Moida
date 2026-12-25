import { RunEnding } from './run-ending';

// 실행 하나를 밖에서 멈추는 까닭 둘: 러너가 멈춘다, 같은 일을 다시 빌려 새 실행이 온다 (LiveRuns).
// 러너가 멈추면 일을 돌려주고, 물러나는 실행은 아무것도 알리지 않는다: 알리면 새 실행의 일을 끝내거나 돌려주게 된다
export class RunStop {
  private readonly cut = new AbortController();
  /** 어느 까닭이든 멈추면 울린다 */
  readonly signal: AbortSignal;

  constructor(runner: AbortSignal) {
    this.signal = AbortSignal.any([runner, this.cut.signal]);
  }

  /** 새 실행에 자리를 내준다 */
  replace(): void {
    this.cut.abort();
  }

  get replaced(): boolean {
    return this.cut.signal.aborted;
  }

  get aborted(): boolean {
    return this.signal.aborted;
  }

  /** 멈춘 실행의 끝 */
  get ending(): RunEnding {
    return this.replaced ? RunEnding.over() : RunEnding.release('러너가 멈춰요');
  }
}
