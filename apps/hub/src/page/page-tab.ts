import { DeskTabs } from '../desktop/desk-tabs';
import { NET, PageFrames } from './page-frames';
import type { PagePart } from './page-shapes';
import type { PageWire } from './page-wire';

// 맡은 탭 하나 (docs/허브.md 8n장). 앞에 있는 창의 탭만 다루고, 어느 탭인지 하나로 정해지지 않으면 다루지 않는다.
// 이 탭에서 눌러 열린 새 탭은 이어서 다룬다. 쿠키 · 저장된 로그인은 읽지 않는다

interface Target {
  readonly targetId: string;
  readonly type: string;
  readonly title: string;
  readonly url: string;
  readonly openerId?: string;
}

/** 페이지가 띄운 확인 창. 떠 있는 동안 페이지를 읽을 수 없다 */
export interface PageDialog {
  readonly type: string;
  readonly message: string;
}

/** 같은 주소의 탭이 이보다 많으면 고르지 않는다 */
const SAME_MAX = 4;
/** 페이지에 심지 않고 따로 두는 자리의 이름 */
const WORLD = 'moida';

type Json = Readonly<Record<string, unknown>>;

export class PageTab {
  dialog: PageDialog | null = null;
  /** 다른 페이지를 불러오는 중 */
  loading = false;
  /** 다른 페이지로 간 횟수 */
  moves = 0;
  /** 누른 자리를 함께 보는 화면 (5d-10장) */
  saw: ((method: string, params: Readonly<Record<string, unknown>>) => void) | null = null;
  /** 페이지가 보낸 요청과 답 (page-sent.ts) */
  net: ((method: string, params: Json, session: string) => void) | null = null;
  /** 바꾸는 요청을 막는 탭의 소식 (walk/walk-guard.ts). 주면 틀에 따로 붙지 않는다 */
  guard: ((method: string, params: Json) => void) | null = null;
  /** 사람에게 보이지 않는 탭 */
  private behind = false;
  /** 끌기를 Chrome이 넘겨주었다: 놓을 때까지의 자료 */
  dragged: unknown = null;
  /** 페이지가 파일 고르는 창을 열려고 했다: 파일을 넣을 칸. 창은 뜨지 않는다 */
  picking: number | null = null;
  /** 마지막으로 누른 틀: 키는 여기로 간다 */
  private typing: string;
  private readonly frames: PageFrames;
  private framed = false;
  private readonly quiet: () => void;

  private constructor(
    private readonly wire: PageWire,
    readonly id: string,
    private readonly session: string,
  ) {
    this.typing = session;
    this.frames = new PageFrames(wire, session, (m, p, base, from) => {
      this.picked(m, p, base);
      this.carried(m, p, from);
    });
    this.quiet = wire.listen(session, (method, params) => {
      this.heard(method, params);
      this.picked(method, params, 0);
      this.carried(method, params, session);
      if (this.guard) this.guard(method, params);
      else this.frames.took(method, params, session);
    });
  }

  /** 주소가 같고 지금 보이는 탭. 하나가 아니면 null */
  static async find(wire: PageWire, url: string, title: string): Promise<PageTab | null> {
    const pages = (await PageTab.targets(wire)).filter((t) => PageTab.same(t.url, url));
    if (pages.length === 0 || pages.length > SAME_MAX) return null;
    const seen: PageTab[] = [];
    for (const page of pages) {
      const tab = await PageTab.open(wire, page.targetId);
      if (await tab.visible()) seen.push(tab);
      else await tab.close();
    }
    const named = seen.filter((tab) => {
      const name = pages.find((t) => t.targetId === tab.id)?.title;
      return !!name && title.startsWith(name);
    });
    const mine = seen.length === 1 ? seen[0] : named.length === 1 ? named[0] : undefined;
    for (const tab of seen) if (tab !== mine) await tab.close();
    await mine?.focus();
    return mine ?? null;
  }

  /** 주소가 맞고 지금 보이는 탭. 하나가 아니면 null */
  static async shown(wire: PageWire, fits: (url: string) => boolean): Promise<PageTab | null> {
    const seen: PageTab[] = [];
    for (const page of (await PageTab.targets(wire)).filter((t) => fits(t.url))) {
      const tab = await PageTab.open(wire, page.targetId);
      if (await tab.visible()) seen.push(tab);
      else await tab.close();
    }
    const [one] = seen;
    if (one && seen.length === 1) return one;
    for (const tab of seen) await tab.close();
    return null;
  }

  /**
   * 화면이 잠겨 있을 때 (8r장): 이름이 맞는 탭, 없으면 주소를 뒤에서 새 탭으로 연다. 어느 탭이 보이는지는 묻지 않는다.
   * fits가 아니라고 한 주소의 탭은 고르지 않는다
   */
  static async away(
    wire: PageWire,
    want: { readonly tab: string | null; readonly url: string | null },
    fits: (url: string) => boolean,
  ): Promise<{ tab: PageTab; fresh: boolean } | null> {
    const pages = want.tab ? (await PageTab.targets(wire)).filter((t) => fits(t.url)) : [];
    const [found] = DeskTabs.named(pages, want.tab ?? '');
    let id = found?.targetId;
    if (!id && want.url)
      id = (
        await wire.send<{ targetId: string }>('Target.createTarget', {
          url: want.url,
          background: true,
        })
      ).targetId;
    if (!id) return null;
    const tab = await PageTab.open(wire, id);
    await tab.focus();
    tab.behind = true;
    return { tab, fresh: !found };
  }

  /** 뒤에서 여는 빈 탭. 다 쓰면 shut으로 닫는다 */
  static async blank(wire: PageWire): Promise<PageTab> {
    const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
      background: true,
    });
    const tab = await PageTab.open(wire, targetId);
    await tab.focus();
    tab.behind = true;
    return tab;
  }

  static async open(wire: PageWire, targetId: string): Promise<PageTab> {
    const { sessionId } = await wire.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const tab = new PageTab(wire, targetId, sessionId);
    for (const part of ['Page', 'DOM', 'Accessibility']) await tab.send(`${part}.enable`);
    return tab;
  }

  /** 여기서 눌러 새로 열린 탭. 없으면 null */
  async opened(before: ReadonlySet<string>): Promise<PageTab | null> {
    const fresh = (await PageTab.targets(this.wire)).filter(
      (t) => t.openerId === this.id && !before.has(t.targetId),
    );
    const [one] = fresh;
    if (!one || fresh.length > 1) return null;
    const tab = await PageTab.open(this.wire, one.targetId);
    await tab.focus();
    return tab;
  }

  /** 지금 열려 있는 탭들 */
  async others(): Promise<ReadonlySet<string>> {
    return new Set((await PageTab.targets(this.wire)).map((t) => t.targetId));
  }

  async url(): Promise<string> {
    return (await this.top()).url;
  }

  /** 지금 페이지. inside를 주면 그 사이트의 틀도 따로 붙어 읽는다. 첫 덩이가 맨 위 페이지다 */
  async parts(inside: ((url: string) => boolean) | null): Promise<readonly PagePart[]> {
    if (inside && !this.framed) {
      this.framed = true;
      await this.send('Page.setInterceptFileChooserDialog', { enabled: true });
      await this.send('Network.enable', NET);
      await this.frames.watch();
    }
    const top = await PageFrames.read(this.wire, this.session);
    if (!top) return [];
    const inner = inside ? await this.frames.parts(top.snap, inside) : [];
    return [{ ...top, owner: null }, ...inner];
  }

  /** 요소 하나가 든 틀을 품은 요소 */
  owner(id: number): Promise<number> | null {
    return this.frames.owner(id);
  }

  /** 두 요소가 같은 틀에 있는가 */
  together(a: number, b: number): boolean {
    return this.frames.spot(a).session === this.frames.spot(b).session;
  }

  /** 요소 하나에 대한 물음. 그 요소가 든 틀에 묻고, 답의 요소 번호도 그 틀의 것으로 돌려준다 */
  async on<T = Json>(id: number, method: string, params: Json = {}, named = true): Promise<T> {
    const spot = this.frames.spot(id);
    const args = named ? { ...params, backendNodeId: spot.id } : params;
    const out = await this.wire.send<T & { backendNodeId?: number }>(method, args, spot.session);
    return out.backendNodeId === undefined
      ? out
      : { ...out, backendNodeId: out.backendNodeId + (id - spot.id) };
  }

  /** 요소 하나에 정한 일을 시킨다 (값 넣기). 페이지의 코드와 섞이지 않는 자리에서 한다 */
  async call(id: number, frame: string, code: string, args: readonly unknown[]): Promise<unknown> {
    const { executionContextId } = await this.on<{ executionContextId: number }>(
      ...([id, 'Page.createIsolatedWorld', { frameId: frame, worldName: WORLD }, false] as const),
    );
    const { object } = await this.on<{ object: { objectId: string } }>(id, 'DOM.resolveNode', {
      executionContextId,
    });
    const out = await this.on<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
      id,
      'Runtime.callFunctionOn',
      {
        objectId: object.objectId,
        functionDeclaration: code,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
      },
      false,
    );
    return out.exceptionDetails ? null : out.result?.value;
  }

  /**
   * 마우스 · 키처럼 페이지가 확인 창을 띄울 수 있는 일. 창이 뜨면 닫을 때까지 Chrome이 답하지 않으므로
   * 창이 떴으면 바로 돌아온다. at은 누르는 요소: 그 틀에서 누르고, 뒤의 키도 그 틀로 간다
   */
  async act(method: string, params: Json, at?: number): Promise<void> {
    if (this.dialog) return;
    this.saw?.(method, params);
    if (at !== undefined) this.typing = this.frames.spot(at).session;
    await this.raced(this.wire.send(method, params, this.typing));
  }

  /** 끝나거나, 확인 창이 뜰 때까지 */
  private async raced(sent: Promise<unknown>): Promise<void> {
    sent.catch(() => {});
    let timer: NodeJS.Timeout | undefined;
    const raised = new Promise<void>((resolve) => {
      timer = setInterval(() => this.dialog && resolve(), 20);
    });
    try {
      await Promise.race([sent, raised]);
    } finally {
      clearInterval(timer);
    }
  }

  /** 읽기. 읽는 사이 확인 창이 뜨면 Chrome이 답하지 않으므로 null */
  async peek<T>(asked: Promise<T>): Promise<T | null> {
    let out: T | null = null;
    await this.raced(
      asked.then((got) => {
        out = got;
      }),
    );
    return out;
  }

  /** 확인 창에 답한다 */
  async reply(accept: boolean): Promise<void> {
    await this.send('Page.handleJavaScriptDialog', { accept });
    this.dialog = null;
  }

  send<T = Readonly<Record<string, unknown>>>(
    method: string,
    params: Readonly<Record<string, unknown>> = {},
  ): Promise<T> {
    return this.wire.send<T>(method, params, this.session);
  }

  /** 손을 뗀다. 탭은 그대로 둔다 */
  async close(): Promise<void> {
    this.quiet();
    await this.wire.send('Target.detachFromTarget', { sessionId: this.session }).catch(() => null);
  }

  /** 뒤에서 연 탭은 Chrome이 그리지 않아 사진이 찍히지 않는다: 찍는 동안만 그리게 한다 */
  async drawn<T>(shoot: () => Promise<T>): Promise<T> {
    if (!this.behind) return shoot();
    await this.send('Page.startScreencast', { format: 'jpeg', maxWidth: 16, maxHeight: 16 });
    try {
      return await shoot();
    } finally {
      await this.send('Page.stopScreencast').catch(() => null);
    }
  }

  /** 이 일이 연 탭을 닫는다 */
  async shut(): Promise<void> {
    await this.wire.send('Target.closeTarget', { targetId: this.id }).catch(() => null);
    this.quiet();
  }

  /** 다른 창이 앞에 있어도 칸을 누르면 글을 쓸 수 있게. 보이는 탭을 가린 뒤에만 켠다 */
  async focus(): Promise<void> {
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  }

  private async visible(): Promise<boolean> {
    const contextId = await this.world((await this.top()).id);
    const out = await this.send<{ result?: { value?: unknown } }>('Runtime.evaluate', {
      expression: 'document.visibilityState',
      contextId,
      returnByValue: true,
    });
    return out.result?.value === 'visible';
  }

  private async top(): Promise<{ id: string; url: string }> {
    const { frameTree } = await this.send<{ frameTree: { frame: { id: string; url: string } } }>(
      'Page.getFrameTree',
    );
    return frameTree.frame;
  }

  private async world(frameId: string): Promise<number> {
    const { executionContextId } = await this.send<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId, worldName: WORLD },
    );
    return executionContextId;
  }

  private carried(method: string, params: Json, session: string): void {
    if (method.startsWith('Network.')) this.net?.(method, params, session);
  }

  /** 요청 하나의 답 */
  async answer(requestId: string, session: string): Promise<string> {
    const out = await this.wire.send<{ body: string; base64Encoded: boolean }>(
      'Network.getResponseBody',
      { requestId },
      session,
    );
    return out.base64Encoded ? Buffer.from(out.body, 'base64').toString('utf8') : out.body;
  }

  private picked(method: string, params: Json, base: number): void {
    if (method === 'Input.dragIntercepted') this.dragged = params.data;
    if (method === 'Page.fileChooserOpened' && typeof params.backendNodeId === 'number')
      this.picking = params.backendNodeId + base;
  }

  private heard(method: string, params: Readonly<Record<string, unknown>>): void {
    // 맨 위 틀의 번호는 탭의 번호와 같다
    const top = params.frameId === this.id;
    if (method === 'Page.javascriptDialogOpening')
      this.dialog = { type: String(params.type), message: String(params.message ?? '') };
    else if (method === 'Page.javascriptDialogClosed') this.dialog = null;
    else if (method === 'Page.frameStartedLoading' && top) this.loading = true;
    else if (method === 'Page.frameStoppedLoading' && top) this.loading = false;
    else if (method === 'Page.frameNavigated') {
      const frame = params.frame as { parentId?: string } | undefined;
      if (frame && !frame.parentId) this.moves += 1;
    }
  }

  static async targets(wire: PageWire): Promise<readonly Target[]> {
    const out = await wire.send<{ targetInfos: Target[] }>('Target.getTargets');
    return out.targetInfos.filter((t) => t.type === 'page');
  }

  private static same(a: string, b: string): boolean {
    const plain = (raw: string) => raw.replace(/#.*$/, '').replace(/\/$/, '');
    return plain(a) === plain(b);
  }
}
