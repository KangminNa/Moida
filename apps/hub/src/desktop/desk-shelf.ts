import { HandError, type VerbContext } from '../hands';
import type { DeskOpen } from './desk-open';
import { DeskOverview, type DeskWindowFull } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import { type DeskTab, DeskTabs } from './desk-tabs';
import type { DeskWindow } from './desk-watch';

// 화면을 보는 모델에게 주는 목록 (V3a 2026-12-22, docs/허브.md 5q장): 열린 창 · 브라우저 탭 · 깔린 앱.
// 사진에는 맨 위의 창만 보인다. 목록이 있으면 뒤에 있는 창과 탭을 찾아 헤매지 않고 번호나 이름으로 바로 간다.
// 이 스크립트가 닿을 수 없는 앱은 목록에도 없고, 고를 때 쓰기 권한을 다시 본다

const WINDOWS_MAX = 20;
const TABS_MAX = 40;
const APPS_MAX = 120;
/** 탭을 읽는 브라우저 창의 수 */
const BROWSERS_MAX = 4;
const TITLE_MAX = 60;

interface OpenTab extends DeskTab {
  readonly window: DeskWindow;
}

export class DeskShelf {
  /** 모델에게 준 탭 번호의 차례 */
  private tabs: readonly OpenTab[] = [];
  private installed: readonly { name: string; app: string }[] = [];

  constructor(
    private readonly overview: DeskOverview,
    private readonly opener: DeskOpen,
    private readonly tab: DeskTabs,
  ) {}

  /** 일의 첫 창: 이름이 맞는 탭 → 주소 · 앱 열기 → 지금 화면(null) */
  async start(
    want: { readonly app: string | null; readonly url?: unknown; readonly tab: string | null },
    ctx: VerbContext,
  ): Promise<DeskWindow | null> {
    if (want.tab) {
      const all = await this.open(await this.reachable(ctx), ctx);
      const mine = want.app?.toLowerCase();
      const [found] = DeskTabs.named(
        all.filter((t) => !mine || t.window.app.toLowerCase() === mine),
        want.tab,
      );
      if (found) return this.go(found, ctx);
    }
    if (!want.app) return null;
    const w = await this.opener.find({ app: want.app, url: want.url }, ctx);
    await this.opener.use(w, ctx);
    return w;
  }

  /** 목록 글. 앱을 정한 일이면 깔린 앱은 뺀다 */
  async lines(app: string | null, ctx: VerbContext): Promise<string[]> {
    const windows = await this.reachable(ctx);
    this.tabs = (await this.open(windows, ctx)).slice(0, TABS_MAX);
    this.installed = app
      ? []
      : (await this.overview.installed(ctx))
          .filter((a) => !DeskPolicy.blocked(a.app) && ctx.allows(a.app, 'write'))
          .slice(0, APPS_MAX);
    const list = windows
      .slice(0, WINDOWS_MAX)
      .map((w) => `${w.app} "${DeskShelf.cut(w.title)}"${w.minimized ? ' (내려 둠)' : ''}`);
    return [
      ...(list.length > 0 ? [`열린 창: ${list.join(' · ')}`] : []),
      ...this.tabLines(),
      ...(this.installed.length > 0
        ? [`깔린 앱: ${this.installed.map((a) => DeskShelf.label(a)).join(' · ')}`]
        : []),
    ];
  }

  /** 모델이 고른 탭 · 앱으로 */
  to(
    act: { readonly kind: 'tab'; readonly n: number } | { readonly kind: 'open'; app: string },
    ctx: VerbContext,
  ): Promise<DeskWindow> {
    return act.kind === 'tab' ? this.toTab(act.n, ctx) : this.toApp(act.app, ctx);
  }

  /** 목록의 탭 번호로 간다. 바뀌었으면 새 목록을 오류에 실어 모델이 다시 고르게 한다 */
  private async toTab(n: number, ctx: VerbContext): Promise<DeskWindow> {
    const found = this.tabs[n - 1];
    if (!found) throw new HandError('not_found', `${n}번 탭이 목록에 없어요`);
    try {
      return await this.go(found, ctx);
    } catch (error) {
      if (!(error instanceof HandError) || error.code !== 'stale_target') throw error;
      this.tabs = (await this.open(await this.reachable(ctx), ctx)).slice(0, TABS_MAX);
      throw new HandError('stale_target', [error.message, ...this.tabLines()].join(' '));
    }
  }

  /** 앱을 연다 (떠 있으면 그 창으로). 보이는 이름으로 적어도 찾는다 */
  private async toApp(raw: string, ctx: VerbContext): Promise<DeskWindow> {
    const q = raw.trim().toLowerCase();
    const app = this.installed.find((a) => a.name.toLowerCase() === q)?.app ?? raw;
    const name = DeskPolicy.app(app);
    if (name && !ctx.allows(name, 'write'))
      throw new HandError('out_of_scope', `${name}은 권한 밖이에요`);
    const w = await this.opener.find({ app }, ctx);
    await this.opener.use(w, ctx);
    return w;
  }

  private async go(found: OpenTab, ctx: VerbContext): Promise<DeskWindow> {
    if (!ctx.allows(found.window.app, 'write'))
      throw new HandError('out_of_scope', `${found.window.app}은 권한 밖이에요`);
    await this.opener.use(found.window, ctx);
    const title = await this.tab.go(found.window, found, ctx, await this.opener.behind(ctx));
    return { ...found.window, title };
  }

  private async reachable(ctx: VerbContext): Promise<DeskWindowFull[]> {
    return (await this.overview.all(ctx)).filter(
      (w) => !!w.title && !DeskOverview.hidden(w, ctx) && ctx.allows(w.app, 'write'),
    );
  }

  private async open(windows: readonly DeskWindow[], ctx: VerbContext): Promise<OpenTab[]> {
    const out: OpenTab[] = [];
    const browsers = windows.filter((w) => DeskPolicy.browser(w.app, w.bundle));
    for (const window of browsers.slice(0, BROWSERS_MAX))
      for (const t of await this.tab.of(window, ctx)) out.push({ ...t, window });
    return out;
  }

  private tabLines(): string[] {
    if (this.tabs.length === 0) return [];
    const one = (t: OpenTab, i: number) =>
      `[${i + 1}] ${t.window.app} "${DeskShelf.cut(t.title)}"${t.active ? ' (보이는 탭)' : ''}`;
    return [`브라우저 탭: ${this.tabs.map(one).join(' · ')}`];
  }

  private static label(a: { name: string; app: string }): string {
    return a.name.toLowerCase() === a.app.toLowerCase() ? a.app : `${a.name}(${a.app})`;
  }

  /** 창 · 탭의 이름은 남이 적은 글이다: 한 줄로, 따옴표 없이 */
  private static cut(title: string): string {
    const line = title.replace(/[\s"]+/g, ' ').trim();
    return line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX)}…` : line;
  }
}
