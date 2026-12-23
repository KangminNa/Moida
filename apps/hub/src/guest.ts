import { type Denial, type Hand, type Mode, Permits, type ScriptScope } from './permits';

// 팀 사람이 허락받아 이 컴퓨터를 쓰는 일 (O5b 2026-12-23, docs/팀.md 7장). 서버가 맡기기 전에 걸렀어도 앱이 동작마다 다시 본다:
// Moda에게 준 권한 ∩ 그 사람의 허락 ∩ 스크립트의 범위. 기한은 이 컴퓨터의 시계로 재고, 끊겨 있어도 지나면 닫힌다

/** 서버가 준 허락 하나 (grants의 shares). personId가 null이면 관리자, until이 null이면 거둘 때까지 */
export interface Share {
  readonly id: string;
  readonly personId: string | null;
  readonly name: string | null;
  readonly hand: Hand;
  readonly target: string;
  readonly mode: Mode;
  readonly until: string | null;
}

/** 답을 기다리는 요청 하나 (grants의 asks). 답은 웹에서만 한다 */
export interface ShareAsk {
  readonly id: string;
  readonly name: string | null;
  readonly hand: Hand;
  readonly target: string;
  readonly mode: Mode;
  readonly term: 'hour' | 'today' | 'open';
  readonly reason: string;
}

/** 일을 시킨 사람 */
export interface Guest {
  readonly name: string;
  readonly permits: GuestPermits;
}

/** 한 사람의 권한: 컴퓨터의 권한과 그 사람의 허락을 둘 다 물을 때마다 지금 것으로 본다. 저장소의 사본은 열지 않는다 */
export class GuestPermits extends Permits {
  /** 지금까지 한 동작의 손 · 대상 · 모드: 허락이 바뀌면 이것이 아직 되는지 본다 */
  private readonly used = new Map<string, readonly [Hand, string | null, Mode]>();

  constructor(
    private readonly owner: () => Permits,
    private readonly shares: () => readonly Share[],
  ) {
    super(false, []);
  }

  override deny(scope: ScriptScope, hand: Hand, target: string | null, mode: Mode): Denial | null {
    const denial = this.owner().deny(scope, hand, target, mode);
    if (denial) return denial;
    if (!this.shared(hand, target, mode)) return 'not_shared';
    this.used.set(JSON.stringify([hand, target, mode]), [hand, target, mode]);
    return null;
  }

  /** 도는 스크립트를 이어도 되는가: 범위가 아직 허락 안이고, 한 동작들도 아직 되는가 */
  still(scope: ScriptScope): boolean {
    const inside = scope.hands.every((hand) => {
      const targets = (hand === 'desktop' ? scope.apps : scope.folders) ?? [];
      const wanted = targets.length > 0 ? targets : [null];
      return wanted.every((t) => this.shared(hand, t, 'read'));
    });
    return (
      inside &&
      [...this.used.values()].every(
        ([hand, target, mode]) =>
          this.owner().deny(scope, hand, target, mode) === null && this.shared(hand, target, mode),
      )
    );
  }

  private shared(hand: Hand, target: string | null, mode: Mode): boolean {
    return this.shares().some(
      (s) =>
        s.hand === hand &&
        (mode === 'read' || s.mode === 'write') &&
        Permits.covers(hand, s.target, target),
    );
  }
}

/** 받은 허락 모두. 가장 먼저 끝나는 때에 맞춰 changed를 부른다 */
export class ShareDesk {
  private static readonly TIMER_MAX = 2 ** 31 - 1;
  private shares: readonly Share[] = [];
  private timer: NodeJS.Timeout | null = null;
  asks: readonly ShareAsk[] = [];

  constructor(
    private readonly owner: () => Permits,
    /** 허락이 바뀌었거나 하나가 끝났다: 도는 스크립트를 다시 본다 */
    private readonly changed: () => void,
  ) {}

  put(shares: readonly Share[], asks: readonly ShareAsk[]): void {
    this.shares = shares;
    this.asks = asks;
    this.arm();
    this.changed();
  }

  /** 기한이 남은 허락 */
  get list(): readonly Share[] {
    const now = Date.now();
    return this.shares.filter((s) => s.until === null || Date.parse(s.until) > now);
  }

  has(shareId: string): boolean {
    return this.shares.some((s) => s.id === shareId);
  }

  guest(personId: string | null): Guest {
    const mine = () => this.list.filter((s) => s.personId === personId);
    return {
      name: mine().find((s) => s.name)?.name ?? '다른 사람',
      permits: new GuestPermits(this.owner, mine),
    };
  }

  private arm(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ends = this.list.flatMap((s) => (s.until === null ? [] : [Date.parse(s.until)]));
    if (ends.length === 0) return;
    const wait = Math.min(Math.max(0, Math.min(...ends) - Date.now()), ShareDesk.TIMER_MAX);
    this.timer = setTimeout(() => {
      this.arm();
      this.changed();
    }, wait + 5);
    this.timer.unref?.();
  }
}
