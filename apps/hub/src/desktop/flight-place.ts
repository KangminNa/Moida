import { HandError, type VerbContext } from '../hands';
import { DeskFail } from './desk-client';
import { DeskOverview, type DeskWindowFull } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskWindow } from './desk-watch';
import type { FlightParts } from './flight-acts';

// desktop.do가 일하는 자리 (docs/허브.md 5i-3장). 사람이 컴퓨터를 쓰는 중이면 Moda 자리에서 그 창만 보고 그 창에만 누른다.
// 그 앱이 뒤에서 받지 않으면 화면을 써도 되는지 한 번 묻고, 좋다고 하면 그 일이 끝날 때까지 앞에서 한다.
// 사람이 그 창을 쓰기 시작하면 멈춘다 (desk-seat.ts).
// 앱 전체가 뒤에서 되지 않으면 기억해 두고(desk-ways.ts) 다음 일은 처음부터 앞에서 한다.
// 화면을 써야 하면 사람이 손을 뗀 틈에 가져온다. 사람이 매번 묻기를 고른 앱이거나 손을 떼지 않을 때만 묻는다

/** 창을 보지 못한 까닭 가운데 앞으로 가져오면 될 것 (뒤에서 검게만 찍히는 창이 있다) */
const UNSEEN = ['needs_front', 'secure'];

/** 그 창에만 보내는 손가락의 인자. 앞에서 하면 비어 있다 */
export type Only = { readonly window: string; readonly quiet: true } | Record<string, never>;

/** 모델에게 알리는 한 줄 */
export const BEHIND_LINE =
  '이 창은 사람이 쓰는 화면 뒤에 있습니다. 사진에는 이 창만 보입니다. 단축키보다 보이는 단추 · 메뉴를 누르세요. 글은 칸을 누른 바로 뒤에만 쓸 수 있고, Enter 뒤에는 칸을 다시 누릅니다. 다른 앱은 open, 다른 탭은 tab으로 갑니다';

type Parts = Pick<FlightParts, 'quiet' | 'seat' | 'opener' | 'overview' | 'desk' | 'ways' | 'wait'>;

/** 사람이 이만큼 손을 떼면 창을 가져온다 (초). 1초마다 보고, 1분이 지나면 묻는다 */
const REST_S = 3;
const REST_TRIES = 60;

export class FlightPlace {
  /** 이미 본 창. 일하는 사이 새로 뜬 창(대화창)으로는 따라간다 */
  private known: Set<string> | null = null;
  /** 한 번 다른 길을 찾게 한 키 */
  private readonly told = new Set<string>();

  constructor(
    private readonly p: Parts,
    private readonly ctx: VerbContext,
  ) {}

  /** 뒤에서 하는 중인가 */
  on(): Promise<boolean> {
    return this.p.quiet.on(this.ctx);
  }

  /** 그 앱의 창을 열거나 옮기기 전: 뒤에서 되지 않는 앱이면 헛수고하지 않고 바로 앞에서 */
  async entering(app: string | null): Promise<void> {
    if (!app || !this.p.ways.broken(app) || !(await this.on())) return;
    await this.front(`${app}은 뒤에서 되지 않아 창을 앞으로 가져와야 해요`, app);
  }

  /** 모델에게 알리는 줄들. 앞에서 하면 없다 */
  async lines(home: DeskWindow | null): Promise<string[]> {
    if (!(await this.on())) return [];
    const keys = home ? this.p.ways.keys(home.app) : [];
    if (keys.length === 0) return [BEHIND_LINE];
    return [
      BEHIND_LINE,
      `이 앱은 뒤에 있을 때 ${keys.join(' · ')} 키를 받지 않습니다. 처음부터 같은 일을 하는 보이는 단추를 누르세요`,
    ];
  }

  /** 손대기 직전: 뒤에서 하는 중이면 그 창. 사람이 그 창을 쓰기 시작했으면 멈춘다 */
  async behind(home: DeskWindow | null): Promise<DeskWindow | null> {
    if (!home || !(await this.on())) return null;
    if (!this.ctx.allows(home.app, 'write'))
      throw new HandError('out_of_scope', `${home.app}은 다룰 수 없는 창이에요`);
    await this.p.seat.check(home, this.ctx);
    return home;
  }

  static only(w: DeskWindow | null): Only {
    return w ? { window: w.window, quiet: true } : {};
  }

  /** 지금 볼 창. 우리가 누른 뒤 새로 뜬 그 앱의 창으로 따라가고, 하던 창이 닫혔으면 남은 창으로 */
  async window(home: DeskWindow): Promise<DeskWindowFull> {
    const all = await this.p.overview.all(this.ctx);
    // 하던 창이 띄운 묻는 창은 그 창의 사진에 함께 있다
    const mine = all.filter(
      (w) =>
        w.app === home.app &&
        w.owner !== home.window &&
        !w.minimized &&
        !DeskOverview.hidden(w, this.ctx),
    );
    const { known } = this;
    // 브라우저의 새 창은 사람이 연 것일 수 있다: 따라가지 않는다
    const follows = known !== null && !DeskPolicy.browser(home.app, home.bundle);
    const fresh = follows ? mine.find((w) => !known.has(w.window)) : undefined;
    this.known = new Set([...(known ?? []), ...mine.map((w) => w.window)]);
    const same = mine.find((w) => w.window === home.window);
    const next = fresh ?? same ?? mine[0];
    if (!next) throw new HandError('not_found', `${home.app}의 창이 닫혔어요`);
    if (next === same) {
      await this.p.seat.check(next, this.ctx);
      // 자리로 옮기지 않은 창(자리를 껐거나 옮길 수 없는 창)을 사람이 쓰는 중이다
      if (next.front) throw new HandError('needs_front', '사람이 쓰는 창이에요');
    } else await this.p.opener.use(next, this.ctx, next === fresh);
    return next;
  }

  /** 그 키를 뒤에서 받는가. 처음 받지 않으면 모델이 단추를 찾게 하고, 그래도 그 키면 needs_front. typing이면 글을 치던 칸이 있다 */
  async takes(key: string, w: DeskWindow, typing: boolean): Promise<void> {
    if (!(await this.on())) return;
    try {
      const args = { ...FlightPlace.only(w), keys: key, dry: true };
      await this.p.desk.call('keys', args, this.ctx.signal);
    } catch (error) {
      if (FlightPlace.code(error) !== 'needs_front' || this.told.has(key)) throw error;
      // 고른 칸이 없어서 못 받은 것은 앱의 탓이 아니다
      if (typing) this.p.ways.deaf(w.app, key);
      this.told.add(key);
      throw new HandError(
        'not_found',
        `뒤에 있는 창이라 ${key} 키를 받지 않았습니다. 같은 일을 하는 보이는 단추(보내기 · 검색 · 저장)를 누르세요. 칸에 치던 중이면 그 칸을 먼저 누르세요. 다른 길이 없으면 같은 명령을 다시 내세요`,
      );
    }
  }

  /** 뒤에서 누르지 못했다: 화면을 써도 되는지 묻는다. 물을 일이 아니면 그대로 실패 */
  async acted(error: unknown, home: DeskWindow | null): Promise<void> {
    await this.fall(error, ['needs_front'], home);
  }

  /** 뒤에서 보지 못했다 */
  async seen(error: unknown, home: DeskWindow | null): Promise<void> {
    await this.fall(error, UNSEEN, home);
  }

  private async fall(error: unknown, codes: string[], home: DeskWindow | null): Promise<void> {
    if (!codes.includes(FlightPlace.code(error)) || !(await this.on())) throw error;
    if (home && error instanceof DeskFail && error.whole) this.p.ways.fails(home.app);
    await this.front(`${home?.app ?? '이'} 창을 앞으로 가져와 이어서 해요`, home?.app);
  }

  /** 사람이 손을 떼면 이 일이 끝날 때까지 앞에서 한다. 매번 묻기를 고른 앱이거나 손을 떼지 않으면 써도 되는지 묻는다 */
  async front(why: string, app: string | null = null): Promise<void> {
    const free = !(app && this.p.ways.asks(app)) && (await this.resting());
    if (!free && !(await this.ctx.ask(`잠깐 화면을 써도 될까요? ${why}`)))
      throw new HandError('declined', '화면을 쓰지 않기로 해서 멈췄어요');
    this.p.quiet.allow(this.ctx);
  }

  /** 사람이 손을 뗄 때까지 기다린다. 계속 쓰고 있으면 false */
  private async resting(): Promise<boolean> {
    for (let i = 0; i < REST_TRIES; i++) {
      const idle = await this.p.quiet.humanIdle(this.ctx.signal);
      if (idle === null || idle >= REST_S) return true;
      await this.p.wait(1000);
      this.ctx.signal.throwIfAborted();
    }
    return false;
  }

  private static code(error: unknown): string {
    return error instanceof HandError ? error.code : '';
  }
}
