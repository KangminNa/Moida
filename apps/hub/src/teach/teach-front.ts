import { DeskBrowser } from '../desktop/desk-browser';
import type { DeskClient } from '../desktop/desk-client';
import type { DeskWindow } from '../desktop/desk-watch';

// 사람이 지금 보고 있는 Chrome 창 (docs/허브.md 8r-2장). 보여 줄 창을 따로 고르게 하지 않는다

/** 앞에 있는 Chrome 창. 시크릿 창이면 private, Chrome이 아니거나 읽지 못하면 null */
export type Front = { readonly window: string; readonly url: string; readonly title: string };
export type FrontNow = Front | 'private' | null;

const CHROME: ReadonlySet<string> = new Set(['chrome', 'google chrome']);

export class TeachFront {
  private readonly browser: DeskBrowser;

  constructor(private readonly desk: Pick<DeskClient, 'call'>) {
    this.browser = new DeskBrowser(desk as DeskClient);
  }

  async now(): Promise<FrontNow> {
    const w = (await this.desk.call('front').catch(() => null)) as DeskWindow | null;
    if (!w || !TeachFront.chrome(w)) return null;
    const out = (await this.desk.call('tabs', { window: w.window }).catch(() => null)) as {
      private?: boolean;
    } | null;
    if (out?.private) return 'private';
    // 시크릿 창인지 모르면 보지 않는다
    if (!out) return null;
    const url = await this.browser.url(w, new AbortController().signal).catch(() => null);
    return url ? { window: w.window, url, title: w.title } : null;
  }

  private static chrome({ app, bundle }: DeskWindow): boolean {
    return bundle
      ? bundle.toLowerCase() === 'com.google.chrome'
      : CHROME.has(app.toLowerCase().replace(/\.exe$/, ''));
  }
}
