import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskPolicy } from './desk-policy';
import type { DeskWindow } from './desk-watch';

// 브라우저도 데스크톱 손으로 (H4f, docs/허브.md 8l장). 사람이 쓰던 브라우저 창을 다른 앱처럼 나무로 읽고 누른다.
// 사이트는 창의 지금 주소로 안다(손가락의 url: Windows는 문서 요소의 값, macOS는 웹 영역의 AXURL).
// 쓰기 전에 그 주소의 호스트가 스크립트의 sites 안이어야 한다 (sites가 비면 브라우저 전체).
// 사이트를 여는 길은 open{app, url}: 주소 막대에 치고 Enter를 누르지 않고 브라우저에 주소를 넘긴다

export class DeskBrowser {
  constructor(private readonly desk: DeskClient) {}

  /** open{app, url}의 주소: 없으면 null, 열 수 없으면 실패 */
  static openUrl(app: string, raw: unknown, ctx: VerbContext): string | null {
    if (raw === undefined) return null;
    const url = DeskPolicy.webUrl(raw);
    if (!url) throw new HandError('out_of_scope', 'http · https 주소만 열어요');
    if (!DeskPolicy.browser(app))
      throw new HandError('out_of_scope', `${app}은 브라우저가 아니에요 (url은 브라우저로)`);
    if (!ctx.site(url)) throw DeskBrowser.outside(url);
    return url;
  }

  /** 브라우저 창의 지금 주소 (브라우저가 아니거나 못 읽으면 null) */
  async url(w: DeskWindow, signal: AbortSignal): Promise<string | null> {
    if (!DeskPolicy.browser(w.app, w.bundle)) return null;
    const out = (await this.desk.call('url', { window: w.window }, signal).catch(() => null)) as {
      url?: unknown;
    } | null;
    return typeof out?.url === 'string' ? out.url : null;
  }

  /** 쓰기 전: 브라우저 창이면 지금 사이트가 scope.sites 안이어야 한다 */
  async guard(w: DeskWindow, ctx: VerbContext): Promise<void> {
    if (!DeskPolicy.browser(w.app, w.bundle)) return;
    const url = await this.url(w, ctx.signal);
    if (ctx.site(url)) return;
    throw url
      ? DeskBrowser.outside(url)
      : new HandError('out_of_scope', '지금 사이트를 읽지 못했어요');
  }

  private static outside(url: string): HandError {
    return new HandError('out_of_scope', `${new URL(url).hostname}은 범위 밖의 사이트예요`);
  }
}
