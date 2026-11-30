// 러너의 자리 (MOIDA_RUNNER_CONCURRENCY): 동시에 도는 일을 세고, 자리가 빌 때까지 기다리게 한다.
// 일 하나는 다른 일과 상관없이 끝까지 간다 (JobRun · SigninRun이 각자 자리 · AI CLI · 보고를 가진다).
// 사이트 일(대상이 있는 브라우저 작업)은 자리가 남아도 브라우저 자리 수(BrowserSlot.size, 기본 3)까지만 빌린다 (2026-11-30).
// 같은 사이트끼리의 차례 · 결재된 클릭과의 차례는 BrowserSlot이 나눈다. 둘러보기는 일마다 새 컨텍스트라 여럿이 함께 돈다.
export class JobPool {
  private readonly running = new Set<Promise<void>>();
  private readonly browsing = new Set<Promise<void>>();

  constructor(private slots: number) {}

  /** 동시에 하는 일의 수 */
  get size(): number {
    return this.slots;
  }

  /**
   * 자리 수를 바꾼다 (관리자가 러너 메뉴에서 정한 값, next_jobs의 concurrency, 2026-11-20). 바뀌었으면 true.
   * 줄여도 도는 일은 끝까지 가고, 그만큼 다음 빌리기가 줄어든다
   */
  resize(slots: number): boolean {
    const next = Math.min(Math.max(Math.trunc(slots), 1), JobPool.SLOTS_MAX);
    if (next === this.slots) return false;
    this.slots = next;
    return true;
  }

  /** 자리 수의 상한 (MOIDA_RUNNER_CONCURRENCY와 같다) */
  private static readonly SLOTS_MAX = 8;

  /** 지금 더 빌릴 수 있는 일의 수 */
  get free(): number {
    return Math.max(0, this.size - this.running.size);
  }

  /** 사이트 일이 브라우저 자리 수만큼 도는 중인가 (그동안 next_jobs에 브라우저를 알리지 않는다) */
  browserFull(limit: number): boolean {
    return this.browsing.size >= Math.max(limit, 1);
  }

  /** 일 하나를 자리에 앉힌다. 끝나면 저절로 자리가 빈다. work는 거절되지 않아야 한다 (실패는 부른 쪽이 미리 받는다) */
  add(work: Promise<void>, browse = false): void {
    this.running.add(work);
    if (browse) this.browsing.add(work);
    void work.finally(() => {
      this.running.delete(work);
      this.browsing.delete(work);
    });
  }

  /** 자리가 하나라도 빌 때까지 기다린다. stop이 오면 바로 돌아온다 */
  async vacancy(stop: AbortSignal): Promise<void> {
    while (this.free === 0 && !stop.aborted) {
      let leave = () => {};
      const stopped = new Promise<void>((done) => {
        leave = done;
        stop.addEventListener('abort', leave, { once: true });
      });
      await Promise.race([...this.running, stopped]);
      stop.removeEventListener('abort', leave);
    }
  }

  /** 도는 일이 모두 끝날 때까지 (멈출 때: 일마다 AI CLI를 끄고 돌려준다) */
  async drain(): Promise<void> {
    await Promise.all([...this.running]);
  }
}
