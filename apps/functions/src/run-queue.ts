/** 줄이 가득 찼다 (503) */
export class QueueFull extends Error {}

// 동시에 도는 함수 호출의 수 (docs/앱함수.md 3장). 자리가 없으면 줄을 서고, 줄도 가득 차면 바로 거절한다:
// 서버는 거절을 기록에 남기고 다음 계기(스케줄 · 이벤트)에 맡긴다. 앱 하나가 자리를 다 쓰지 못하게 앱마다의 한도도 둔다.
export class RunQueue {
  private running = 0;
  private readonly perApp = new Map<string, number>();
  private readonly waiting: Array<{ app: string; go: () => void }> = [];

  constructor(
    private readonly slots: number,
    private readonly appSlots: number,
    private readonly waitMax: number,
  ) {}

  get busy(): number {
    return this.running;
  }

  /** 자리를 얻어 일을 하고 돌려준다 */
  async run<T>(app: string, work: () => Promise<T>): Promise<T> {
    await this.acquire(app);
    try {
      return await work();
    } finally {
      this.release(app);
    }
  }

  private fits(app: string): boolean {
    return this.running < this.slots && (this.perApp.get(app) ?? 0) < this.appSlots;
  }

  private acquire(app: string): Promise<void> {
    if (this.fits(app)) {
      this.take(app);
      return Promise.resolve();
    }
    if (this.waiting.length >= this.waitMax)
      return Promise.reject(new QueueFull('함수 칸이 바빠요'));
    return new Promise((resolve) => this.waiting.push({ app, go: resolve }));
  }

  private take(app: string): void {
    this.running += 1;
    this.perApp.set(app, (this.perApp.get(app) ?? 0) + 1);
  }

  private release(app: string): void {
    this.running -= 1;
    const left = (this.perApp.get(app) ?? 1) - 1;
    if (left === 0) this.perApp.delete(app);
    else this.perApp.set(app, left);
    const next = this.waiting.findIndex((w) => this.fits(w.app));
    if (next < 0) return;
    const [waiter] = this.waiting.splice(next, 1);
    if (!waiter) return;
    this.take(waiter.app);
    waiter.go();
  }
}
