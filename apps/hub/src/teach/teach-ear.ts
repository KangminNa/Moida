import { callName } from '../page/page-find';
import type { PageItem } from '../page/page-shapes';
import type { PageSnap } from '../page/page-snap';
import type { PageTab } from '../page/page-tab';
import type { PageView } from '../page/page-view';
import { EAR, PAGE, SAW } from './teach-page';

// 사람이 쓰는 탭 하나를 듣는다 (docs/허브.md 8r-2장). 페이지가 바뀔 때마다 읽어 누를 것마다 번호를 붙여 두고,
// 페이지가 준 번호를 그때의 이름으로 바꾼다. 누르자마자 다른 페이지로 가도 이름은 이미 앱에 있다

type Json = Readonly<Record<string, unknown>>;

/** 페이지가 알린 것 하나 */
interface Said {
  readonly k: string;
  readonly n?: number;
  readonly f?: number;
  readonly i?: number;
  readonly r?: 1;
  readonly by?: 'key' | 'hand';
  readonly l?: number;
  readonly h?: number;
}

/** 누른 것 하나. item이 null이면 이름을 모른다 */
export interface Touched {
  readonly item: PageItem | null;
  readonly page: PageSnap | null;
  /** 번호가 없던 것에서 읽은 글 */
  readonly text: string;
  /** 누르는 순간 페이지에서 사라졌다 */
  readonly gone?: boolean;
  /** 꼭 채워야 하는 칸이다 */
  readonly must?: boolean;
}

export type HeardKind =
  | 'down'
  | 'click'
  | 'double'
  | 'right'
  | 'drag'
  | 'wrote'
  | 'chose'
  | 'file'
  | 'enter';

/** 그때 보이던 페이지 */
export interface Shown {
  readonly page: PageSnap | null;
  readonly lines: readonly string[];
}

export interface EarNeeds {
  /** 사람이 한 것 하나. 온 차례 그대로 */
  readonly heard: (kind: HeardKind, at: Touched, more: { index?: number; key?: boolean }) => void;
  /** 쓴 글의 길이와 지문 */
  readonly kept: (length: number, mark: number) => void;
  /** 누르기 바로 전에 보이던 것. key면 키로 누른 것이다 */
  readonly before: (shown: Shown, key: boolean) => void;
  /** 페이지를 다시 읽었다 */
  readonly read: () => void;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

/** 다시 읽는 사이. 읽는 데 오래 걸리는 페이지는 더 쉰다 (ms) */
const GAP_MS = 120;
const REST = 2;
const SPAN = 2 ** 32;
/** 누른 것의 글. 한 칸을 차지하는 메뉴의 줄이면 그 줄의 것 */
const TEXT = `function () {
  const t = this.closest?.('button,a,[role],td,li,label') ?? this;
  const text = String(t.getAttribute?.('aria-label') || t.innerText || t.title || '');
  return { text: text.slice(0, 200), gone: !this.isConnected };
}`;
const LINE = `function () { return this.closest?.('button,a,li,[role=menuitem],[role=option]') ?? null; }`;

export class PageEar {
  /** 번호 → 그 번호가 있던 페이지 */
  private readonly where = new Map<number, { item: PageItem; page: PageSnap }>();
  private readonly marked = new Set<string>();
  /** 듣는 글을 심은 세션들 (틀마다). 값은 그 안의 문서들 */
  private readonly sown = new Map<number, Set<string>>();
  private queue: Promise<unknown> = Promise.resolve();
  private reading: Promise<void> | null = null;
  private again = false;
  private over = false;
  private last = 0;
  private cost = 0;

  constructor(
    readonly tab: PageTab,
    readonly view: PageView,
    private readonly needs: EarNeeds,
  ) {}

  async start(): Promise<void> {
    this.tab.watched = (payload, context, base) => this.took(payload, context, base);
    await this.sow(0);
    await this.look();
  }

  /** 온 것을 다 적었다 */
  async settled(): Promise<void> {
    await this.needs.wait(MOVING_MS);
    while (this.reading) await this.reading;
    await this.queue;
  }

  async stop(): Promise<void> {
    this.over = true;
    this.tab.watched = null;
    await this.tab.close();
  }

  /** 지금 페이지를 읽고 번호를 붙인다. 읽는 중이면 끝난 뒤 한 번 더 */
  look(): Promise<void> {
    this.again = true;
    this.reading ??= this.loop().finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async loop(): Promise<void> {
    while (this.again && !this.over) {
      const rest = Math.max(GAP_MS, this.cost * REST) - (this.needs.now() - this.last);
      if (rest > 0) await this.needs.wait(rest);
      this.again = false;
      const from = this.needs.now();
      if (await this.view.read().catch(() => false)) {
        await this.put().catch(() => null);
        this.needs.read();
      }
      this.last = this.needs.now();
      this.cost = this.last - from;
    }
  }

  /** 틀 하나에 듣는 글을 심는다. base는 그 틀의 번호 간격 */
  private async sow(base: number): Promise<void> {
    if (this.sown.has(base)) return;
    this.sown.set(base, new Set());
    const send = (method: string, params: Json = {}) =>
      this.tab.on(base + 1, method, params, false);
    await send('Runtime.enable');
    await send('Runtime.addBinding', { name: SAW, executionContextName: 'moida' });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE, worldName: 'moida' });
  }

  private async put(): Promise<void> {
    const { page } = this.view;
    if (!page) return;
    const frames = new Map<string, { base: number; items: PageItem[] }>();
    for (const item of page.items.values()) {
      this.where.set(item.n, { item, page });
      const base = item.id - (item.id % SPAN);
      const at = frames.get(item.frame) ?? { base, items: [] };
      at.items.push(item);
      frames.set(item.frame, at);
    }
    await Promise.all([...frames].map(([frame, { base, items }]) => this.fill(frame, base, items)));
  }

  private async fill(frame: string, base: number, items: readonly PageItem[]): Promise<void> {
    await this.sow(base);
    const on = <T>(method: string, params: Json) => this.tab.on<T>(base + 1, method, params, false);
    const { executionContextId } = await on<{ executionContextId: number }>(
      'Page.createIsolatedWorld',
      { frameId: frame, worldName: 'moida' },
    );
    const ask = (expression: string) =>
      on<{ result: { objectId?: string } }>('Runtime.evaluate', {
        expression,
        contextId: executionContextId,
      });
    await ask(PAGE);
    const ear = (await ask(EAR)).result.objectId;
    const fresh = items.filter((i) => !this.marked.has(`${executionContextId}:${base}:${i.n}`));
    await Promise.all(
      fresh
        .map(async (item) => {
          const { object } = await on<{ object: { objectId: string } }>('DOM.resolveNode', {
            backendNodeId: item.id % SPAN,
            executionContextId,
          });
          await on('Runtime.callFunctionOn', {
            objectId: ear,
            functionDeclaration: 'function (el, n, no) { this.put(el, n, no); }',
            arguments: [{ objectId: object.objectId }, { value: item.n }, { value: item.secret }],
          });
          this.marked.add(`${executionContextId}:${base}:${item.n}`);
        })
        .map((one) => one.catch(() => null)),
    );
    await ask(`${EAR}.done()`);
  }

  private took(payload: string, context: number, base: number): void {
    if (this.over) return;
    const said = JSON.parse(payload) as Said;
    if (said.k === 'moved') {
      void this.look();
      return;
    }
    if (said.k === 'kept') {
      this.needs.kept(Number(said.l), Number(said.h));
      return;
    }
    const press = said.k === 'down' || said.by === 'key';
    const shown = { page: this.view.page, lines: this.view.lines };
    const known = said.n ? this.where.get(said.n) : undefined;
    const at = known
      ? Promise.resolve({ ...known, text: '' })
      : this.resolve(Number(said.f ?? 0), context, base);
    this.queue = this.queue.then(async () => {
      const got = await at;
      if (press) this.needs.before(shown, said.by === 'key');
      const touched = said.r ? { ...got, must: true } : got;
      this.needs.heard(said.k as HeardKind, touched, {
        ...(said.i === undefined ? {} : { index: said.i }),
        ...(said.by === 'key' ? { key: true } : {}),
      });
    });
    void this.look();
  }

  /** 번호를 붙이기 전에 눌렀다: 누른 것을 지금 페이지에서 찾는다 */
  private async resolve(f: number, context: number, base: number): Promise<Touched> {
    const none = { item: null, page: null, text: '' };
    const on = <T>(method: string, params: Json) => this.tab.on<T>(base + 1, method, params, false);
    try {
      const { result } = await on<{ result: { objectId?: string } }>('Runtime.evaluate', {
        expression: `${EAR}.fresh(${f})`,
        contextId: context,
      });
      if (!result.objectId) return none;
      const [said, line, { node }] = await Promise.all([
        on<{ result: { value?: { text?: string; gone?: boolean } } }>('Runtime.callFunctionOn', {
          ...{ objectId: result.objectId, functionDeclaration: TEXT, returnByValue: true },
        }),
        on<{ result: { objectId?: string } }>('Runtime.callFunctionOn', {
          ...{ objectId: result.objectId, functionDeclaration: LINE },
        }),
        on<{ node: { backendNodeId: number } }>('DOM.describeNode', { objectId: result.objectId }),
      ]);
      const row = line.result.objectId
        ? (
            await on<{ node: { backendNodeId: number } }>('DOM.describeNode', {
              objectId: line.result.objectId,
            })
          ).node.backendNodeId + base
        : 0;
      await this.look();
      const { page } = this.view;
      const id = node.backendNodeId + base;
      const over = [...(page?.items.values() ?? [])].filter((i) => page?.covers(i.id, id));
      const item = over.find((a) => !over.some((b) => a !== b && page?.covers(a.id, b.id)));
      // 펼친 메뉴의 줄이 저를 연 것 안에 들어 있다: 연 것의 이름이 아니라 줄의 글이다
      const inside = item && row && item.id !== row && page?.covers(item.id, row);
      return item && page && !inside
        ? { item, page, text: '' }
        : { ...none, text: said.result.value?.text ?? '', gone: said.result.value?.gone === true };
    } catch {
      return none;
    }
  }

  static name({ item, page, text }: Touched): string {
    return (item ? callName(page, item) : text).replace(/\s+/g, ' ').trim();
  }
}

/** 마지막에 누른 것의 소식이 다 올 때까지 (ms) */
const MOVING_MS = 200;
