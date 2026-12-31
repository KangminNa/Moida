// 손을 대는 스크립트의 줄 (H3c, 줄 나누기 2026-12-29, docs/허브.md 5d-2장). 서로 닿지 않는 일은 나란히, 닿는 일은 차례대로 한다.
//   사본 안의 파일 · 셸(copy)    → 사본마다 하나씩
//   데스크톱(screen)             → 컴퓨터에 하나. 스크립트가 아니라 작업(owner)이 빌린다
//   그 밖(all)                   → 모두와 차례대로 (셸이 다른 일이 쓰는 폴더를 건드리는 교차를 막는다)
// 화면을 빌린 작업이 끝나거나(leave) 1분 동안 화면을 쓰지 않으면 다음 작업에 넘긴다. 이을 것이 없는 스크립트(once)는 끝나자마자 넘긴다. 넘길 때마다 handover로 알려
// 앞의 화면을 보고 정한 자리를 버리게 한다.
// 미리 보기(dry_run)는 손을 대지 않아 줄을 서지 않는다. 기다리는 동안 앞에 몇 개가 있는지 알리고(queued), 멈추면 줄에서 빠진다

export interface Lane {
  /** 이 사본 안에서만 하는 일이면 그 폴더 */
  readonly copy: string | null;
  /** 화면을 쓰면 빌리는 작업 */
  readonly screen: string | null;
  /** 모두와 차례대로 */
  readonly all: boolean;
  /** 사람이 방금 눌러 보낸 것: 빌린 작업을 기다리지 않고 스크립트 사이에 끼어든다 */
  readonly now?: boolean;
  /** 이을 스크립트가 없다: 끝나면 화면을 붙들지 않는다 */
  readonly once?: boolean;
}

export const ALONE: Lane = { copy: null, screen: null, all: true };

interface Waiting {
  readonly id: string;
  readonly lane: Lane;
  readonly go: () => void;
}

export class ActingLock {
  private static readonly IDLE_MS = 60_000;
  private readonly running = new Map<string, Lane>();
  private readonly line: Waiting[] = [];
  /** 화면을 빌린 작업 */
  private seat: string | null = null;
  private idle: NodeJS.Timeout | null = null;
  /** 빌린 작업이 끝났는데 스크립트가 아직 돈다 */
  private leaving = false;
  /** 마지막으로 화면을 쓴 작업 */
  private last: string | null = null;

  constructor(
    private readonly handover: () => void = () => {},
    private readonly idleMs = ActingLock.IDLE_MS,
  ) {}

  get waiting(): number {
    return this.line.length;
  }

  /** 차례가 오면 풀린다. 앞에 있는 수는 ahead로 알린다 (바로 잡으면 알리지 않는다). 멈추면 signal의 까닭으로 거절 */
  take(id: string, lane: Lane, signal: AbortSignal, ahead: (n: number) => void): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const entry: Waiting = {
        id,
        lane,
        go: () => {
          signal.removeEventListener('abort', quit);
          resolve();
        },
      };
      const quit = () => {
        const i = this.line.indexOf(entry);
        if (i >= 0) this.line.splice(i, 1);
        reject(signal.reason);
        this.pump();
      };
      signal.addEventListener('abort', quit, { once: true });
      this.line.push(entry);
      this.pump();
      if (this.line.includes(entry)) ahead(this.before(entry));
    });
  }

  /** 스크립트가 끝났다: 닿던 다음 차례에게. 화면은 작업이 끝날 때까지 빌려 둔다 */
  release(id: string): void {
    const lane = this.running.get(id);
    if (!lane) return;
    this.running.delete(id);
    if (lane.screen !== null && lane.screen === this.seat) {
      if (lane.once) this.leave(lane.screen);
      else this.rest(lane.screen);
    }
    this.pump();
  }

  /** 작업이 끝났거나 사람의 답을 기다린다: 빌린 화면을 넘긴다. 도는 스크립트가 있으면 그것이 끝난 뒤에 */
  leave(owner: string): void {
    if (this.seat !== owner) return;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.leaving = this.uses(owner);
    if (this.leaving) return;
    this.seat = null;
    this.pump();
  }

  /** 빌린 작업의 스크립트가 끝났다: 다음 것을 잠깐 기다린다 */
  private rest(owner: string): void {
    if (this.leaving) {
      this.leave(owner);
      return;
    }
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.leave(owner), this.idleMs);
    this.idle.unref();
  }

  private uses(owner: string): boolean {
    return [...this.running.values()].some((lane) => lane.screen === owner);
  }

  /** 줄을 앞에서부터 보며 시작할 수 있는 것을 시작한다 */
  private pump(): void {
    const passed: Lane[] = [];
    for (const entry of [...this.line]) {
      const { lane } = entry;
      // 다른 작업이 화면을 빌려 기다리는 것은 뒤의 일을 막지 않는다 (빌린 작업의 다음 스크립트가 뒤에 있을 수 있다)
      if (this.lent(lane)) continue;
      const near = [...this.running.values(), ...passed];
      if (near.some((other) => ActingLock.touch(lane, other))) {
        passed.push(lane);
        continue;
      }
      this.line.splice(this.line.indexOf(entry), 1);
      this.begin(entry);
    }
  }

  private begin({ id, lane, go }: Waiting): void {
    this.running.set(id, lane);
    if (lane.screen !== null) {
      if (!lane.now) {
        this.seat = lane.screen;
        this.leaving = false;
        if (this.idle) clearTimeout(this.idle);
        this.idle = null;
      }
      if (this.last !== null && this.last !== lane.screen) this.handover();
      this.last = lane.screen;
    }
    go();
  }

  /** 다른 작업이 화면을 빌려 갔나 */
  private lent(lane: Lane): boolean {
    return lane.screen !== null && !lane.now && this.seat !== null && this.seat !== lane.screen;
  }

  private before(entry: Waiting): number {
    const ahead = this.line.slice(0, this.line.indexOf(entry)).map((other) => other.lane);
    const near = [...this.running.values(), ...ahead];
    const n = near.filter((other) => ActingLock.touch(entry.lane, other)).length;
    // 빌린 작업이 스크립트 사이에 있으면 도는 것에 없다
    const resting = this.lent(entry.lane) && this.seat !== null && !this.uses(this.seat);
    return n + (resting ? 1 : 0);
  }

  private static touch(a: Lane, b: Lane): boolean {
    if (a.all || b.all) return true;
    if (a.screen !== null && b.screen !== null) return true;
    return a.copy !== null && a.copy === b.copy;
  }
}
