import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskPolicy } from './desk-policy';
import type { DeskWindow } from './desk-watch';

// 브라우저도 데스크톱 손으로 (H4f, docs/허브.md 8l장). 사람이 쓰던 브라우저 창을 다른 앱처럼 나무로 읽고 누른다.
// 사이트는 창의 지금 주소로 안다(손가락의 url: Windows는 문서 요소의 값, macOS는 웹 영역의 AXURL).
// 쓰기 전에 그 주소의 호스트가 스크립트의 sites 안이어야 한다 (sites가 비면 브라우저 전체).
// 로그인한 Moida 서버의 화면은 sites와 상관없이 누르지 않는다(own_console, 5z-4장): 권한 · 승인은 사람이 직접 누른다.
// 사이트를 여는 길은 open{app, url}: 주소 막대에 치고 Enter를 누르지 않고 브라우저에 주소를 넘긴다

/** 창에 열린 것: 사이트의 주소, 새 탭 · 설정 같은 브라우저 자신의 화면(inner), 읽지 못함(null) */
type Page = { readonly url: string } | 'inner' | null;

export class DeskBrowser {
  constructor(
    private readonly desk: DeskClient,
    /** 로그인한 Moida 서버의 주소. 로그인 전이면 null */
    private readonly server: () => string | null = () => null,
  ) {}

  /** open{app, url}의 주소: 없으면 null, 열 수 없으면 실패 */
  openUrl(app: string, raw: unknown, ctx: VerbContext): string | null {
    if (raw === undefined) return null;
    const url = DeskPolicy.webUrl(raw);
    if (!url) throw new HandError('out_of_scope', 'http · https 주소만 열어요');
    if (!DeskPolicy.browser(app))
      throw new HandError('out_of_scope', `${app}은 브라우저가 아니에요 (url은 브라우저로)`);
    this.check(url, ctx);
    return url;
  }

  /** 브라우저 창의 지금 주소 (브라우저가 아니거나 못 읽으면 null) */
  async url(w: DeskWindow, signal: AbortSignal): Promise<string | null> {
    if (!DeskPolicy.browser(w.app, w.bundle)) return null;
    const page = await this.page(w.window, signal);
    return page && page !== 'inner' ? page.url : null;
  }

  /** 쓰기 전: 브라우저 창이면 지금 사이트가 scope.sites 안이고 Moida의 화면이 아니어야 한다. 읽지 못하면 하지 않는다 */
  async guard(w: DeskWindow, ctx: VerbContext): Promise<void> {
    if (!DeskPolicy.browser(w.app, w.bundle)) return;
    const page = w.window ? await this.page(w.window, ctx.signal) : null;
    if (page && page !== 'inner') return this.check(page.url, ctx);
    if (!ctx.site(null)) throw DeskBrowser.unread();
    if (page === null) await this.around(w, ctx);
  }

  /**
   * 고르는 목록 · 메뉴처럼 문서가 없는 창: 같은 브라우저의 보이는 창들로 본다.
   * 하나라도 읽혀야 하고, 그 가운데 Moida의 화면이 있으면 하지 않는다 (어느 창의 메뉴인지 모른다)
   */
  private async around(w: DeskWindow, ctx: VerbContext): Promise<void> {
    const out = (await this.desk.call('windows', { app: w.app }, ctx.signal).catch(() => null)) as {
      windows?: (DeskWindow & Shown)[];
    } | null;
    const near = (out?.windows ?? []).filter(
      (x) => x.window !== w.window && !x.minimized && x.here !== false,
    );
    const pages = await Promise.all(near.map((x) => this.page(x.window, ctx.signal)));
    if (!pages.some((p) => p !== null)) throw DeskBrowser.unread();
    for (const p of pages) if (p && p !== 'inner') this.check(p.url, ctx);
  }

  private async page(window: string, signal: AbortSignal): Promise<Page> {
    const out = (await this.desk.call('url', { window }, signal).catch(() => null)) as {
      url?: unknown;
      inner?: unknown;
    } | null;
    signal.throwIfAborted();
    if (typeof out?.url === 'string') return { url: out.url };
    return out?.inner === true ? 'inner' : null;
  }

  /** 이 주소에 손대도 되는가: Moida의 화면이 아니고 스크립트의 sites 안 */
  check(url: string, ctx: VerbContext): void {
    this.console(url);
    if (!ctx.site(url))
      throw new HandError('out_of_scope', `${new URL(url).hostname}은 범위 밖의 사이트예요`);
  }

  /** Moida의 화면이면 실패 */
  console(url: string): void {
    const server = this.server();
    if (server && DeskBrowser.host(url) === DeskBrowser.host(server))
      throw new HandError('own_console', 'Moida 화면은 사람이 직접 눌러요');
  }

  /** 호스트 · 포트 (http와 https의 기본 포트는 같은 것으로, 끝의 점은 뺀다) */
  private static host(raw: string): string | null {
    if (!URL.canParse(raw)) return null;
    const { hostname, port } = new URL(raw);
    return `${hostname.replace(/\.$/, '')}:${port}`;
  }

  private static unread(): HandError {
    return new HandError('out_of_scope', '지금 사이트를 읽지 못했어요');
  }
}

/** 창 목록의 줄에 붙는 것 */
interface Shown {
  readonly minimized?: boolean;
  /** 지금 데스크톱에 있는가 */
  readonly here?: boolean;
}
