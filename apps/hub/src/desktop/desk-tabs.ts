import { HandError, type Verb, type VerbContext } from '../hands';
import type { DeskBrowser } from './desk-browser';
import type { DeskClient } from './desk-client';
import { DeskPolicy } from './desk-policy';
import { DeskQuiet } from './desk-quiet';
import type { DeskWindow } from './desk-watch';

// 브라우저의 탭 (V3a 2026-12-22, docs/허브.md 5q장). 탭 막대의 이름과 차례만 읽는다: 뒤에 있는 탭의 주소는 알 수 없다.
// 스크립트에 사이트 범위가 있으면 목록을 주지 않는다(범위 밖 사이트의 이름이다). 고른 뒤에는 주소를 보고, 밖이면 원래 탭으로 돌아간다.
// 시크릿 창의 탭은 손가락이 내지 않는다. 고르기는 번호와 이름을 함께 보내 그사이 바뀐 탭을 고르지 않게 한다

type Args = Readonly<Record<string, unknown>>;

export interface DeskTab {
  /** 왼쪽부터 1 */
  readonly n: number;
  readonly title: string;
  readonly active: boolean;
}

/** 화면 전체 보기에 탭을 싣는 브라우저 창의 수 */
const WINDOWS_MAX = 4;
/** 고른 탭의 주소가 읽힐 때까지 (ms) */
const URL_MS = 200;

export class DeskTabs {
  constructor(
    private readonly desk: DeskClient,
    private readonly browser: DeskBrowser,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 창의 탭들. 브라우저가 아니거나 못 읽거나 보면 안 되면 빈 목록 */
  async of(w: DeskWindow, ctx: VerbContext): Promise<readonly DeskTab[]> {
    if (!DeskPolicy.browser(w.app, w.bundle) || !ctx.allows(w.app) || !ctx.site(null)) return [];
    return this.read(w, ctx);
  }

  /** 화면 전체 보기의 창 줄에 탭을 붙인다 */
  async onto<T extends { id: string; app: string; title: string; hidden: boolean }>(
    lines: readonly T[],
    ctx: VerbContext,
  ): Promise<(T & { tabs?: readonly DeskTab[] })[]> {
    let left = WINDOWS_MAX;
    const out: (T & { tabs?: readonly DeskTab[] })[] = [];
    for (const line of lines) {
      const look = !line.hidden && DeskPolicy.browser(line.app) && left-- > 0;
      const tabs = look ? await this.of({ ...line, window: line.id }, ctx) : [];
      out.push(tabs.length > 0 ? { ...line, tabs } : line);
    }
    return out;
  }

  /** 탭 하나로 간다. title은 목록의 이름(n이 있을 때)이거나 이름의 일부. 돌려주는 것은 그 탭의 이름 */
  async go(
    w: DeskWindow,
    want: { readonly n?: unknown; readonly title?: unknown },
    ctx: VerbContext,
    quiet = false,
  ): Promise<string> {
    if (!DeskPolicy.browser(w.app, w.bundle))
      throw new HandError('not_found', `${w.app}은 브라우저가 아니에요`);
    // 사람이 보고 있는 창의 탭을 배경에서 바꾸지 않는다
    const front = quiet ? await this.front(ctx) : null;
    if (front?.window === w.window) throw DeskQuiet.front('보고 있는 창의 탭 바꾸기');
    try {
      return await this.change(w, want, ctx, quiet);
    } finally {
      // 접근성 동작만으로도 브라우저가 앞으로 나올 때가 있다: 사람이 쓰던 창을 다시 앞으로
      if (front && (await this.front(ctx).catch(() => null))?.window === w.window)
        await this.desk.call('focus', { window: front.window }, ctx.signal).catch(() => null);
    }
  }

  private async change(
    w: DeskWindow,
    want: { readonly n?: unknown; readonly title?: unknown },
    ctx: VerbContext,
    quiet: boolean,
  ): Promise<string> {
    const before = await this.read(w, ctx);
    const tab = DeskTabs.choose(before, want);
    await this.select(w, tab, ctx, quiet);
    if (ctx.site(null)) return tab.title;
    await this.wait(URL_MS);
    try {
      await this.browser.guard(w, ctx);
    } catch (error) {
      const was = before.find((t) => t.active);
      if (was && was.n !== tab.n) await this.select(w, was, ctx, quiet).catch(() => null);
      throw error;
    }
    return tab.title;
  }

  /** 스크립트의 동작 둘: tabs(지금 창의 탭) · tab{title, n?, id?, app?}(그 탭으로) */
  verbs(
    here: () => string | null,
    need: () => DeskWindow,
    move: (args: Args, ctx: VerbContext) => Promise<{ w: DeskWindow; quiet: boolean }>,
    after: (w: DeskWindow, quiet: boolean, ctx: VerbContext) => Promise<void>,
  ): Record<'tabs' | 'tab', Verb> {
    return {
      tabs: {
        mode: 'read',
        target: here,
        confirm: () => false,
        run: async (_args, ctx) => {
          const w = need();
          return { app: w.app, tabs: await this.of(w, ctx) };
        },
      },
      tab: {
        mode: 'read',
        target: (args) => (args.id === undefined ? here() : DeskPolicy.app(args.app)),
        confirm: () => false,
        run: async (args, ctx) => {
          const { w, quiet } = await move(args, ctx);
          const title = await this.go(w, args, ctx, quiet);
          await after({ ...w, title }, quiet, ctx);
          const url = await this.browser.url(w, ctx.signal);
          return { app: w.app, tab: ctx.site(null) ? title : undefined, ...(url ? { url } : {}) };
        },
      },
    };
  }

  private async front(ctx: VerbContext): Promise<DeskWindow | null> {
    return (await this.desk.call('front', {}, ctx.signal)) as DeskWindow | null;
  }

  private async read(w: DeskWindow, ctx: VerbContext): Promise<readonly DeskTab[]> {
    const out = (await this.desk
      .call('tabs', { window: w.window }, ctx.signal)
      .catch(() => null)) as { tabs?: DeskTab[] } | null;
    ctx.signal.throwIfAborted();
    return Array.isArray(out?.tabs) ? out.tabs : [];
  }

  private async select(w: DeskWindow, tab: DeskTab, ctx: VerbContext, quiet: boolean) {
    const { n, title } = tab;
    await this.desk.call('tab', { window: w.window, n, title, quiet }, ctx.signal);
  }

  private static choose(
    tabs: readonly DeskTab[],
    want: { readonly n?: unknown; readonly title?: unknown },
  ): DeskTab {
    if (tabs.length === 0) throw new HandError('not_found', '이 창의 탭을 읽지 못했어요');
    const title = typeof want.title === 'string' ? want.title.trim() : '';
    const n = typeof want.n === 'number' ? want.n : null;
    // 번호와 이름이 같이 오면 그사이 바뀌었는지는 손가락이 고르기 직전에 본다
    if (n !== null && title) return { n, title, active: false };
    const found = n !== null ? tabs.filter((t) => t.n === n) : DeskTabs.named(tabs, title);
    if (found.length > 1)
      throw new HandError('ambiguous', `"${title}" 탭이 ${found.length}개예요. n도 적어요`);
    const [one] = found;
    if (!one) throw new HandError('not_found', '그런 탭이 없어요. desktop.tabs로 다시 보세요');
    return one;
  }

  /** 이름이 같은 것, 없으면 이름에 그 말이 든 것 */
  static named<T extends { readonly title: string }>(tabs: readonly T[], title: string): T[] {
    const q = title.trim().toLowerCase();
    if (!q) return [];
    const same = tabs.filter((t) => t.title.toLowerCase() === q);
    return same.length > 0 ? same : tabs.filter((t) => t.title.toLowerCase().includes(q));
  }
}
