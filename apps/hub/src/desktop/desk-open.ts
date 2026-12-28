import { HandError, type VerbContext } from '../hands';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import type { DeskOverview } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskQuiet } from './desk-quiet';
import type { DeskSeat } from './desk-seat';
import type { DeskWatch, DeskWindow } from './desk-watch';

// 앱 열기 · 창 고르기 (H4, docs/허브.md 8j장). 앱의 창을 찾아(없으면 띄워서 기다린다) 지금 창으로 하고 앞으로 가져온다.
// 배경 창 모드(5i)에서는 앞으로 가져오지 않고, 새로 띄운 앱이 앞을 차지하면 사람이 쓰던 창을 다시 앞으로 둔다

type Args = Readonly<Record<string, unknown>>;

const LAUNCH_MS = 8000;
/** 주소를 읽어 보는 창의 수 */
const BROWSERS_MAX = 4;

export class DeskOpen {
  constructor(
    private readonly parts: {
      readonly desk: DeskClient;
      readonly watch: DeskWatch;
      readonly overview: DeskOverview;
      readonly browser: DeskBrowser;
      readonly quiet: DeskQuiet;
      readonly seat: DeskSeat;
    },
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 앱의 창 하나 (없으면 띄운다). url이면 그 주소를 보고 있는 창, 없으면 그 브라우저의 새 탭에 연다 (H4f · V3a) */
  async find(args: Args, ctx: VerbContext): Promise<DeskWindow> {
    const app = DeskPolicy.app(args.app);
    if (!app) throw new HandError('out_of_scope', '앱 이름만 열어요 (글자 · 숫자 · 공백 · _ -)');
    if (DeskPolicy.blocked(app))
      throw new HandError('secure', `${app}은 데스크톱 손으로 다루지 않아요 (터미널은 shell 손)`);
    const url = this.parts.browser.openUrl(app, args.url, ctx);
    let list = await this.parts.watch.windows(app, ctx);
    const seen = url ? await this.showing(list, url, ctx) : null;
    if (seen) return seen;
    if (list.length === 0 || url) {
      const quiet = await this.parts.quiet.on(ctx);
      const before = quiet
        ? ((await this.parts.desk
            .call('front', {}, ctx.signal)
            .catch(() => null)) as DeskWindow | null)
        : null;
      // 이미 떠 있던 브라우저는 새 탭을 앞 창에 연다: 잠깐 기다려 앞 창을 다시 본다
      const settle = list.length > 0 ? 750 : 0;
      await this.parts.overview.launch(app, url, ctx);
      for (let waited = 0; waited < LAUNCH_MS && (list.length === 0 || waited < settle); ) {
        await this.wait(250);
        waited += 250;
        if (ctx.signal.aborted) throw ctx.signal.reason;
        list = await this.parts.watch.windows(app, ctx);
      }
      // 배경 창 모드: 띄운 앱이 앞을 가져갔으면 사람이 쓰던 창을 다시 앞으로
      if (before && before.app.toLowerCase() !== app.toLowerCase())
        await this.parts.desk
          .call('focus', { window: before.window }, ctx.signal)
          .catch(() => null);
    }
    const pick = list.find((x) => x.front) ?? list[0];
    if (!pick) throw new HandError('timeout', `${app}의 창이 뜨지 않았어요`);
    return pick;
  }

  /** 그 주소를 이미 보고 있는 창 (V3a). 뒤에 있는 탭의 주소는 알 수 없다 */
  private async showing(
    list: readonly DeskWindow[],
    url: string,
    ctx: VerbContext,
  ): Promise<DeskWindow | null> {
    const same = (raw: string) => raw.replace(/#.*$/, '').replace(/\/$/, '');
    for (const w of list.slice(0, BROWSERS_MAX)) {
      const now = await this.parts.browser.url(w, ctx.signal);
      if (now !== null && same(now) === same(url)) return w;
    }
    return null;
  }

  /** 배경 창 모드인가 */
  behind(ctx: VerbContext): Promise<boolean> {
    return this.parts.quiet.on(ctx);
  }

  /** 이 창을 쓸 수 있는지 보고 앞으로 (배경 창 모드면 앞으로 가져오지 않고 Moda 자리로, 5i-2). 돌려주는 것은 결과 */
  async use(
    pick: DeskWindow,
    ctx: VerbContext,
    /** Moda가 누른 뒤 뜬 창 */
    ours = false,
  ): Promise<Readonly<Record<string, unknown>>> {
    if (DeskPolicy.blocked(pick.app, pick.bundle))
      throw new HandError('secure', `${pick.app}은 다루지 않아요`);
    if (!ctx.allows(pick.app)) throw new HandError('out_of_scope', `${pick.app}은 범위 밖이에요`);
    if (await this.parts.quiet.on(ctx)) await this.parts.seat.bring(pick, ctx, ours);
    else {
      await this.parts.desk.call('focus', { window: pick.window }, ctx.signal);
      await this.parts.watch.mark(ctx);
    }
    const url = await this.parts.browser.url(pick, ctx.signal);
    return { app: pick.app, title: pick.title, ...(url ? { url } : {}) };
  }
}
