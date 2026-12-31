import type { AxNode, Snapshot } from './page-shapes';
import { PageLost, type PageWire } from './page-wire';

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

export class PageTab {
  dialog: PageDialog | null = null;
  /** 다른 페이지를 불러오는 중 */
  loading = false;
  /** 다른 페이지로 간 횟수 */
  moves = 0;
  /** 누른 자리를 함께 보는 화면 (5d-10장) */
  saw: ((method: string, params: Readonly<Record<string, unknown>>) => void) | null = null;
  private readonly quiet: () => void;

  private constructor(
    private readonly wire: PageWire,
    readonly id: string,
    private readonly session: string,
  ) {
    this.quiet = wire.listen(session, (method, params) => this.heard(method, params));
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
    await mine?.focused();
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
    await tab.focused();
    return tab;
  }

  /** 지금 열려 있는 탭들 */
  async others(): Promise<ReadonlySet<string>> {
    return new Set((await PageTab.targets(this.wire)).map((t) => t.targetId));
  }

  async url(): Promise<string> {
    return (await this.top()).url;
  }

  snapshot(): Promise<Snapshot> {
    return this.send<Snapshot>('DOMSnapshot.captureSnapshot', {
      computedStyles: ['cursor', 'visibility'],
    });
  }

  /** 틀마다의 접근성 이름. 그사이 사라진 틀은 비운다 */
  async names(frame: string): Promise<readonly AxNode[]> {
    try {
      const out = await this.send<{ nodes: AxNode[] }>('Accessibility.getFullAXTree', {
        frameId: frame,
      });
      return out.nodes;
    } catch (error) {
      if (error instanceof PageLost) throw error;
      return [];
    }
  }

  /** 요소 하나에 정한 일을 시킨다 (값 넣기). 페이지의 코드와 섞이지 않는 자리에서 한다 */
  async call(id: number, frame: string, code: string, args: readonly unknown[]): Promise<unknown> {
    const world = await this.world(frame);
    const { object } = await this.send<{ object: { objectId: string } }>('DOM.resolveNode', {
      backendNodeId: id,
      executionContextId: world,
    });
    const out = await this.send<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(
      'Runtime.callFunctionOn',
      {
        objectId: object.objectId,
        functionDeclaration: code,
        arguments: args.map((value) => ({ value })),
        returnByValue: true,
      },
    );
    return out.exceptionDetails ? null : out.result?.value;
  }

  /**
   * 마우스 · 키처럼 페이지가 확인 창을 띄울 수 있는 일. 창이 뜨면 닫을 때까지 Chrome이 답하지 않으므로
   * 창이 떴으면 바로 돌아온다
   */
  async act(method: string, params: Readonly<Record<string, unknown>>): Promise<void> {
    if (this.dialog) return;
    this.saw?.(method, params);
    await this.raced(this.send(method, params));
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

  /** 다른 창이 앞에 있어도 칸을 누르면 글을 쓸 수 있게. 보이는 탭을 가린 뒤에만 켠다 */
  private async focused(): Promise<void> {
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

  private static async targets(wire: PageWire): Promise<readonly Target[]> {
    const out = await wire.send<{ targetInfos: Target[] }>('Target.getTargets');
    return out.targetInfos.filter((t) => t.type === 'page');
  }

  private static same(a: string, b: string): boolean {
    const plain = (raw: string) => raw.replace(/#.*$/, '').replace(/\/$/, '');
    return plain(a) === plain(b);
  }
}
