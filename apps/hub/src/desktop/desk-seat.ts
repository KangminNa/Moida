import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import type { DeskWindowFull } from './desk-overview';
import type { DeskWindow } from './desk-watch';

// Moda 자리 (docs/허브.md 5i-2장). 배경 창 모드에서 일할 창을 화면 한쪽(이나 둘째 모니터)으로 옮겨 놓고 그 창에만 입력을 보낸다.
// 사람이 지금 쓰는 창은 물어보고 옮긴다. 일하는 사이 사람이 그 창을 누르거나 옮기면 멈춘다.
// 일이 끝나면 옛 자리로 돌려놓는다. 이어지는 스크립트마다 창이 오가지 않게 잠깐 두었다가 옮기고, 사람이 멈추면 바로 옮긴다

export type SeatSide = 'off' | 'left' | 'right' | 'second';

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface Monitor extends Rect {
  /** 작업 표시줄을 뺀 자리 (Windows) */
  readonly work?: Rect;
}

/** 옮겨 온 창 하나 */
interface Seated {
  readonly was: Rect;
  readonly now: Rect;
  readonly minimized: boolean;
}

/** 스크립트가 끝나고 돌려놓기까지 (ms) */
const HOLD_MS = 20_000;
/** 자리의 폭: 화면의 1/3, 그보다 좁으면 이만큼 (화면의 반까지) */
const MIN_W = 640;
/** 이만큼 어긋나면 사람이 옮긴 것으로 본다 */
const SLACK = 8;
/** macOS는 메뉴 막대 · Dock을 뺀 자리를 주지 않아 위아래를 비운다 */
const MAC = { top: 40, bottom: 90 };

export class DeskSeat {
  private readonly seated = new Map<string, Seated>();
  private leaving: NodeJS.Timeout | null = null;
  /** 옮기기 · 돌려놓기는 한 번에 하나 */
  private tail: Promise<unknown> = Promise.resolve();
  /** 일하는 창의 자리가 정해지거나(네모) 일이 끝나면(null) 알린다: O.D가 그 창으로 간다 (5p장) */
  moved: (at: Rect | null) => void = () => {};

  constructor(
    private readonly desk: DeskClient,
    /** 사람이 앱에서 고른 자리 */
    private readonly side: () => SeatSide,
    private readonly holdMs = HOLD_MS,
  ) {}

  /** 이 창을 자리로. 꺼져 있거나 옮길 수 없는 창이면 그대로 둔다. ours면 Moda가 띄운 창이라 앞에 나와 있어도 묻지 않는다 */
  async bring(w: DeskWindow, ctx: VerbContext, ours = false): Promise<void> {
    if (this.side() === 'off' && !ours) return;
    if (this.leaving) clearTimeout(this.leaving);
    this.leaving = null;
    await this.tail;
    const mine = this.seated.get(w.window);
    if (mine) {
      this.moved(mine.now);
      return;
    }
    const windows = await this.windows(ctx.signal);
    const full = windows.find((x) => x.window === w.window);
    // 다른 데스크톱(Space)의 창은 옮기지 않는다
    if (!full || full.here === false) return;
    if (full.front) {
      if (!ours && !(await ctx.ask(`지금 쓰는 "${w.title || w.app}" 창을 Moda 자리로 옮기기`)))
        throw new HandError('declined', '쓰고 있는 창이라 옮기지 않았어요');
      await this.handBack(windows, w, ctx.signal);
    }
    const area = this.side() === 'off' ? null : await this.area(ctx.signal);
    if (area) await this.place(w, area, ctx.signal);
  }

  /** 쓰기 직전: 사람이 그 창을 쓰기 시작했으면 멈추고, 다른 창에 가렸으면 다시 위로 */
  async check(w: DeskWindow, ctx: VerbContext): Promise<void> {
    const mine = this.seated.get(w.window);
    if (!mine) return;
    const now = (await this.windows(ctx.signal)).find((x) => x.window === w.window);
    if (!now) return;
    if (now.rect && !DeskSeat.near(now.rect, mine.now)) {
      // 사람이 옮긴 자리가 그 창의 자리다
      this.seated.delete(w.window);
      throw new HandError('human_input', '사람이 창을 옮겼어요. 멈추고 물어요');
    }
    if (now.front) {
      await this.leave(w.window);
      throw new HandError('human_input', '사람이 그 창을 쓰기 시작해서 돌려놓고 멈췄어요');
    }
    await this.desk.call('place', { window: w.window, ...mine.now }, ctx.signal);
    this.moved(mine.now);
  }

  /** 스크립트가 끝났다: 잠깐 뒤에 모두 돌려놓는다 */
  settle(): void {
    if (this.leaving) clearTimeout(this.leaving);
    this.leaving = null;
    this.moved(null);
    if (this.seated.size === 0) return;
    this.leaving = setTimeout(() => {
      this.leaving = null;
      void this.leaveAll();
    }, this.holdMs);
    this.leaving.unref();
  }

  /** 옮겨 둔 창을 모두 옛 자리로 (사람이 멈춤 · 설정 끄기 · 앱 끄기는 바로) */
  async leaveAll(): Promise<void> {
    this.moved(null);
    await Promise.all([...this.seated.keys()].map((window) => this.leave(window)));
  }

  private leave(window: string): Promise<void> {
    const mine = this.seated.get(window);
    if (!mine) return Promise.resolve();
    this.seated.delete(window);
    const back = async () => {
      const now = (await this.windows()).find((x) => x.window === window);
      // 닫혔거나 사람이 옮긴 창은 그대로 둔다
      if (!now?.rect || !DeskSeat.near(now.rect, mine.now)) return;
      await this.desk.call('place_back', { window, ...mine.was, minimized: mine.minimized });
    };
    const done = this.tail.then(back).catch(() => undefined);
    this.tail = done;
    return done;
  }

  private async place(w: DeskWindow, area: Rect, signal: AbortSignal): Promise<void> {
    type Placed = { was: Rect; now: Rect; minimized: boolean };
    const put = (r: Rect) =>
      this.desk.call('place', { window: w.window, ...r }, signal) as Promise<Placed>;
    // 전체 화면 창 · 관리자 권한 창은 옮기지 못한다: 있는 자리에서 한다
    const first = await put(area).catch((e: unknown) => {
      if (e instanceof HandError && ['not_found', 'secure', 'error'].includes(e.code)) return null;
      throw e;
    });
    if (!first?.now || !first.was) return;
    let now = first.now;
    // 더 좁아지지 않는 창은 화면 밖으로 나가지 않게 안쪽으로 당긴다
    const over = now.x + now.w - (area.x + area.w);
    if (over > SLACK) now = (await put({ ...now, x: area.x - over })).now;
    this.seated.set(w.window, { was: first.was, now, minimized: first.minimized === true });
    this.moved(now);
  }

  /** 쓰던 창을 내주었으니 키보드는 그 아래 창으로: 사람이 치는 글자가 Moda의 창에 섞이지 않게 */
  private async handBack(
    windows: readonly DeskWindowFull[],
    w: DeskWindow,
    signal: AbortSignal,
  ): Promise<void> {
    const next = windows.find((x) => x.window !== w.window && x.here !== false && !x.minimized);
    if (next) await this.desk.call('focus', { window: next.window }, signal);
  }

  private async windows(signal?: AbortSignal): Promise<DeskWindowFull[]> {
    const out = (await this.desk.call('windows', {}, signal)) as { windows?: DeskWindowFull[] };
    return out.windows ?? [];
  }

  /** 고른 자리의 네모. 둘째 모니터가 없으면 첫 화면의 오른쪽 */
  private async area(signal: AbortSignal): Promise<Rect | null> {
    const out = (await this.desk.call('monitors', {}, signal)) as { monitors?: Monitor[] };
    return DeskSeat.areaOf(out.monitors ?? [], this.side(), process.platform === 'darwin');
  }

  static areaOf(monitors: readonly Monitor[], side: SeatSide, mac: boolean): Rect | null {
    const second = side === 'second' ? monitors[1] : undefined;
    const m = second ?? monitors[0];
    if (!m) return null;
    const { x, y, w, h } = m.work ?? m;
    const full = mac ? { x, y: y + MAC.top, w, h: h - MAC.top - MAC.bottom } : { x, y, w, h };
    if (second) return full;
    const width = Math.round(Math.max(w / 3, Math.min(MIN_W, w / 2)));
    return { ...full, x: side === 'left' ? x : x + w - width, w: width };
  }

  private static near(a: Rect, b: Rect): boolean {
    return (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(a[k] - b[k]) <= SLACK);
  }
}
