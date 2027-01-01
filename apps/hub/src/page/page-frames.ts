import type { AxNode, PagePart, Snapshot } from './page-shapes';
import type { PageWire } from './page-wire';

// 페이지가 품은 다른 사이트의 틀 (docs/허브.md 8n-4장). Chrome은 이런 틀을 다른 프로세스에 두어 페이지를 읽을 때 빠진다.
// 틀마다 따로 붙어 읽고, 요소의 번호가 겹치지 않게 틀마다 SPAN씩 밀어 하나의 페이지처럼 잇는다

/** Chrome이 요소에 붙이는 번호(32비트)보다 큰 간격 */
const SPAN = 2 ** 32;
/** 한 번에 읽는 틀의 수. 큰 것부터 */
const FRAMES_MAX = 8;
/** 이보다 작은 틀은 읽지 않는다 (광고 · 집계용, px²) */
const AREA_MIN = 2500;
/** 답하지 않는 틀 하나가 페이지 전체를 붙잡지 않게 (ms) */
const FRAME_MS = 1500;

interface Frame {
  readonly session: string;
  readonly up: string;
  readonly base: number;
  readonly ready: Promise<unknown>;
  /** 이 틀을 품은 요소의 번호 */
  readonly owner: Promise<number>;
}

/** 요청을 듣는 동안 Chrome이 붙들고 있는 답의 크기 (byte) */
export const NET = { maxTotalBufferSize: 10_000_000, maxResourceBufferSize: 1_000_000 };

/** 요소 하나를 물어볼 곳과, 그곳에서의 번호 */
export interface Spot {
  readonly session: string;
  readonly id: number;
}

export class PageFrames {
  private readonly open = new Map<string, Frame>();
  private made = 0;
  /** 사람이 쓰는 것을 보기만 한다: 읽는 것만 켠다 */
  gentle = false;

  constructor(
    private readonly wire: PageWire,
    private readonly root: string,
    /** 틀에서 온 소식 (파일 고르기). base는 그 틀의 번호 간격 */
    private readonly heard: (method: string, params: Json, base: number, session: string) => void,
  ) {}

  /** 지금 있는 틀과 앞으로 생기는 틀에 붙는다 */
  async watch(session = this.root): Promise<void> {
    await this.wire.send(
      'Target.setAutoAttach',
      {
        ...{ autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
        filter: [{ type: 'iframe' }],
      },
      session,
    );
  }

  /** 틀이 생기고 사라지는 소식. up은 소식이 온 세션 */
  took(method: string, params: Json, up: string): void {
    const session = String(params.sessionId);
    if (method === 'Target.detachedFromTarget') this.open.delete(session);
    if (method !== 'Target.attachedToTarget' || this.open.has(session)) return;
    const base = ++this.made * SPAN;
    const { targetId } = params.targetInfo as { targetId: string };
    this.wire.listen(session, (m, p) => {
      this.took(m, p, session);
      this.heard(m, p, base, session);
    });
    const ready = this.prepare(session);
    const owner = this.wire
      .send<{ backendNodeId: number }>('DOM.getFrameOwner', { frameId: targetId }, up)
      .then((at) => at.backendNodeId + (this.open.get(up)?.base ?? 0));
    for (const one of [ready, owner]) one.catch(() => {});
    this.open.set(session, { session, up, base, ready, owner });
  }

  spot(id: number): Spot {
    const frame = this.of(id);
    return { session: frame?.session ?? this.root, id: id % SPAN };
  }

  /** 그 요소가 든 틀을 품은 요소. 맨 위 페이지의 것이면 null */
  owner(id: number): Promise<number> | null {
    return this.of(id)?.owner ?? null;
  }

  /** 화면에 있는 틀들을 읽는다. inside가 아닌 사이트의 것은 읽지 않은 것으로 남는다 */
  async parts(top: Snapshot, inside: (url: string) => boolean): Promise<readonly PagePart[]> {
    const out: PagePart[] = [];
    let level: { snap: Snapshot; session: string }[] = [{ snap: top, session: this.root }];
    while (level.length > 0 && out.length < FRAMES_MAX) {
      const kids = (await Promise.all(level.map((l) => this.inner(l.snap, l.session)))).flat();
      const some = kids.sort((a, b) => b.area - a.area).slice(0, FRAMES_MAX - out.length);
      const read = await Promise.all(
        some.map(async ({ frame, owner }) => {
          const part = await PageFrames.soon(this.part(frame, owner, inside));
          return part && { part, session: frame.session };
        }),
      );
      const got = read.filter((r) => r !== null);
      out.push(...got.map((r) => r.part));
      level = got.map(({ part, session }) => ({ snap: part.snap, session }));
    }
    return out;
  }

  /** 문서들의 글과 접근성 이름 하나씩. base만큼 번호를 민다 */
  static async read(
    wire: PageWire,
    session: string,
    base = 0,
    inside: (url: string) => boolean = () => true,
  ): Promise<Pick<PagePart, 'snap' | 'ax'> | null> {
    const raw = await wire.send<Snapshot>(
      'DOMSnapshot.captureSnapshot',
      { computedStyles: ['cursor', 'visibility'] },
      session,
    );
    if (!inside(raw.strings[raw.documents[0]?.documentURL ?? -1] ?? '')) return null;
    const ax = new Map<number, AxNode>();
    const trees = raw.documents.map((doc) =>
      wire
        .send<{ nodes: AxNode[] }>(
          'Accessibility.getFullAXTree',
          { frameId: raw.strings[doc.frameId] ?? '' },
          session,
        )
        // 그사이 사라진 틀. 연결이 끊긴 것은 다음 읽기가 안다
        .catch(() => ({ nodes: [] })),
    );
    for (const { nodes } of await Promise.all(trees))
      for (const node of nodes)
        if (!node.ignored && node.backendDOMNodeId !== undefined)
          ax.set(node.backendDOMNodeId + base, node);
    return { snap: base === 0 ? raw : PageFrames.shifted(raw, base), ax };
  }

  private async inner(snap: Snapshot, session: string) {
    const kids = [...this.open.values()].filter((f) => f.up === session);
    if (kids.length === 0) return [];
    const areas = new Map<number, number>();
    for (const { nodes, layout } of snap.documents)
      layout.nodeIndex.forEach((node, i) => {
        const [, , w = 0, h = 0] = layout.bounds[i] ?? [];
        areas.set(nodes.backendNodeId[node] ?? -1, w * h);
      });
    const all = await Promise.all(
      kids.map(async (frame) => {
        const owner = (await PageFrames.soon(frame.owner)) ?? -1;
        return { frame, owner, area: areas.get(owner) ?? 0 };
      }),
    );
    return all.filter((k) => k.area >= AREA_MIN);
  }

  private async part(
    frame: Frame,
    owner: number,
    inside: (url: string) => boolean,
  ): Promise<PagePart | null> {
    await frame.ready;
    const read = await PageFrames.read(this.wire, frame.session, frame.base, inside);
    return read && { ...read, owner };
  }

  private async prepare(session: string): Promise<void> {
    const send = (method: string, params: Json = {}) => this.wire.send(method, params, session);
    await Promise.all(['Page', 'DOM', 'Accessibility'].map((d) => send(`${d}.enable`)));
    if (this.gentle) return this.watch(session);
    await Promise.all([
      send('Emulation.setFocusEmulationEnabled', { enabled: true }),
      send('Page.setInterceptFileChooserDialog', { enabled: true }),
      send('Network.enable', NET),
      this.watch(session),
    ]);
  }

  private of(id: number): Frame | undefined {
    const base = id - (id % SPAN);
    return base === 0 ? undefined : [...this.open.values()].find((f) => f.base === base);
  }

  /** 늦거나 실패하면 null */
  private static async soon<T>(asked: Promise<T>): Promise<T | null> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((done) => {
      timer = setTimeout(done, FRAME_MS, null);
    });
    try {
      return await Promise.race([asked.catch(() => null), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private static shifted(snap: Snapshot, base: number): Snapshot {
    const documents = snap.documents.map((d) => ({
      ...d,
      nodes: { ...d.nodes, backendNodeId: d.nodes.backendNodeId.map((id) => id + base) },
    }));
    return { ...snap, documents };
  }
}

type Json = Readonly<Record<string, unknown>>;
