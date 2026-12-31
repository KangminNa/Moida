import { HandError } from '../hands';
import { PageTab } from '../page/page-tab';
import { PageView } from '../page/page-view';
import type { PageWire } from '../page/page-wire';
import type { BlankBrowser, BlankBrowsers } from '../shot/blank-browser';
import { SHOT_SIZES } from '../shot/shot-page';
import type { Json } from './cdp-shapes';
import { LiveCast, type LiveFrame } from './live-cast';
import { LiveHands } from './live-hands';
import { TAPE_CALL, TAPE_CODE, TAPE_WORLD } from './step-tape';

export type LiveSize = 'desk' | 'phone';

export interface LiveHooks {
  /** CDP 소식 하나 (문제를 듣는 곳으로) */
  event(method: string, params: Json): void;
  step(payload: string): void;
  frame(frame: LiveFrame): void;
  /** 주소 · 확인 창이 바뀌었다 */
  changed(): void;
  /** 브라우저가 꺼졌다 */
  gone(): void;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const LOAD_MS = 15_000;
/** 작은 사진: 절반 크기 */
const THUMB = { format: 'jpeg', quality: 55, captureBeyondViewport: false } as const;

// 창 없는 브라우저의 탭 하나를 열어 둔 채 쓴다 (docs/허브.md 5d-10장). 사람은 앱의 화면으로 보고 누르고, Moda는 글로 읽고 누른다.
// 그 개발 서버의 주소만 연다: 다른 곳으로 옮겨 가면 되돌린다
export class LivePage {
  readonly view: PageView;
  readonly cast: LiveCast;
  readonly hands: LiveHands;
  url = '';
  size: LiveSize = 'desk';
  /** 개발 서버 밖으로 가려 했다 */
  strayed = false;
  private world: number | null = null;
  private loaded = false;
  private quietAt = Date.now();
  private readonly going = new Set<string>();

  private constructor(
    private readonly browser: BlankBrowser,
    readonly tab: PageTab,
    private readonly session: string,
    private readonly origin: string,
    private readonly hooks: LiveHooks,
  ) {
    this.view = new PageView(tab, pause, Date.now);
    this.cast = new LiveCast((method, params) => this.send(method, params), hooks.frame);
    this.hands = new LiveHands(
      tab,
      (method, params) => this.send(method, params),
      () => this.world,
    );
    tab.saw = (method, p) => {
      if (method === 'Input.dispatchMouseEvent' && p.type === 'mousePressed')
        this.cast.pointed(Number(p.x), Number(p.y));
    };
  }

  static async open(
    browsers: Pick<BlankBrowsers, 'start'>,
    origin: string,
    hooks: LiveHooks,
    signal: AbortSignal,
  ): Promise<LivePage> {
    const browser = await browsers.start(signal, hooks.gone);
    try {
      const { wire } = browser;
      const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', {
        url: 'about:blank',
      });
      const tab = await PageTab.open(wire, targetId);
      const { sessionId } = await wire.send<{ sessionId: string }>('Target.attachToTarget', {
        targetId,
        flatten: true,
      });
      const page = new LivePage(browser, tab, sessionId, origin, hooks);
      wire.listen(sessionId, (method, params) => page.heard(method, params));
      await page.ready();
      return page;
    } catch (error) {
      await browser.close();
      throw error;
    }
  }

  private async ready(): Promise<void> {
    await Promise.all(
      ['Page', 'Runtime', 'Network', 'Debugger'].map((d) => this.send(`${d}.enable`)),
    );
    await this.send('Debugger.setAsyncCallStackDepth', { maxDepth: 16 });
    // debugger 문이 있는 코드가 화면을 멈추지 않게
    await this.send('Debugger.setSkipAllPauses', { skip: true });
    await this.send('Runtime.addBinding', {
      name: TAPE_CALL,
      executionContextName: TAPE_WORLD,
    });
    await this.send('Page.addScriptToEvaluateOnNewDocument', {
      source: TAPE_CODE,
      worldName: TAPE_WORLD,
    });
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await this.resize('desk');
  }

  get wire(): PageWire {
    return this.browser.wire;
  }

  get path(): string {
    const at = URL.parse(this.url);
    return at && at.origin === this.origin ? `${at.pathname}${at.search}${at.hash}` : '/';
  }

  get box(): { readonly width: number; readonly height: number } {
    const at = SHOT_SIZES[this.size === 'phone' ? 1 : 0];
    return { width: at?.width ?? 1280, height: at?.height ?? 800 };
  }

  async resize(size: LiveSize): Promise<void> {
    this.size = size;
    const phone = size === 'phone';
    await this.send('Emulation.setDeviceMetricsOverride', {
      ...this.box,
      deviceScaleFactor: phone ? 2 : 1,
      mobile: phone,
    });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: phone });
    await this.cast.again(this.box, phone ? 2 : 1);
  }

  /** 주소를 열고 조용해질 때까지 */
  async go(url: string, signal: AbortSignal): Promise<void> {
    this.loaded = false;
    this.strayed = false;
    if (this.tab.dialog) await this.tab.reply(true);
    const { errorText } = await this.send<{ errorText?: string }>('Page.navigate', { url });
    if (errorText && errorText !== 'net::ERR_ABORTED')
      throw new HandError('not_found', `페이지가 열리지 않았어요 (${errorText})`);
    const from = Date.now();
    while (!this.loaded && Date.now() - from < LOAD_MS && !this.tab.dialog) {
      signal.throwIfAborted();
      await pause(50);
    }
    await this.calm(signal, 5000);
  }

  /** 받는 것이 없고 잠시 조용할 때까지, 길어야 max */
  async calm(signal: AbortSignal, max: number, quiet = 400): Promise<void> {
    const from = Date.now();
    this.quietAt = Math.max(this.quietAt, from);
    while (Date.now() - from < max && !this.tab.dialog) {
      signal.throwIfAborted();
      if (this.going.size === 0 && Date.now() - this.quietAt >= quiet) return;
      await pause(50);
    }
  }

  async back(): Promise<void> {
    const h = await this.send<{ currentIndex: number; entries: { id: number; url: string }[] }>(
      'Page.getNavigationHistory',
    );
    const to = h.entries[h.currentIndex - 1];
    if (to && URL.parse(to.url)?.origin === this.origin)
      await this.send('Page.navigateToHistoryEntry', { entryId: to.id });
  }

  /** 지금 화면. small이면 절반 크기 */
  async photo(small: boolean): Promise<string | null> {
    if (this.tab.dialog) return null;
    const { width, height } = this.box;
    const scale = small ? 0.5 : 1;
    const asked = this.send<{ data: string }>('Page.captureScreenshot', {
      ...THUMB,
      clip: { x: 0, y: 0, width, height, scale },
    });
    return (await this.tab.peek(asked).catch(() => null))?.data ?? null;
  }

  async close(): Promise<void> {
    this.cast.stop();
    await this.browser.close();
  }

  private send<T = Json>(method: string, params: Json = {}): Promise<T> {
    return this.wire.send<T>(method, params, this.session);
  }

  private heard(method: string, p: Json): void {
    this.hooks.event(method, p);
    switch (method) {
      case 'Page.loadEventFired':
        this.loaded = true;
        return;
      case 'Page.screencastFrame':
        this.cast.took(p);
        return;
      case 'Page.javascriptDialogOpening':
      case 'Page.javascriptDialogClosed':
        // 확인 창은 탭의 다른 귀(PageTab)가 적는다: 그 뒤에 알린다. 떠날지 묻는 창은 떠나기로 한 뒤라 묻지 않는다
        setImmediate(() => {
          if (this.tab.dialog?.type === 'beforeunload') void this.tab.reply(true).catch(() => {});
          else this.hooks.changed();
        });
        return;
      case 'Page.frameNavigated':
        this.moved(p.frame as { parentId?: string; url: string; unreachableUrl?: string });
        return;
      case 'Page.navigatedWithinDocument':
        if (p.frameId === this.tab.id) {
          this.url = String(p.url);
          this.hooks.changed();
        }
        return;
      case 'Runtime.executionContextCreated': {
        const c = p.context as { id: number; name?: string; auxData?: { frameId?: string } };
        if (c.name === TAPE_WORLD && c.auxData?.frameId === this.tab.id) this.world = c.id;
        return;
      }
      case 'Runtime.bindingCalled':
        // 페이지의 코드가 같은 이름을 불러도 이 자리의 것만 듣는다
        if (p.name === TAPE_CALL && p.executionContextId === this.world)
          this.hooks.step(String(p.payload));
        return;
      case 'Network.requestWillBeSent':
        if (p.type !== 'EventSource' && p.type !== 'WebSocket') this.going.add(String(p.requestId));
        return;
      case 'Network.loadingFinished':
      case 'Network.loadingFailed':
        this.going.delete(String(p.requestId));
        this.quietAt = Date.now();
    }
  }

  private moved(frame: { parentId?: string; url: string; unreachableUrl?: string }): void {
    if (frame.parentId) return;
    this.going.clear();
    const url = frame.unreachableUrl ?? frame.url;
    if (url === 'about:blank') return;
    if (URL.parse(url)?.origin !== this.origin) {
      this.strayed = true;
      const back = this.url || this.origin;
      void this.send('Page.navigate', { url: back }).catch(() => {});
    } else this.url = url;
    this.hooks.changed();
  }
}
