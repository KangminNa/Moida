import { DevToolsSession } from './browser-tabs';
import { DomRoles } from './dom-roles';

/** 다른 출처 iframe(OOPIF)의 CDP 대상: /json/list의 type "iframe" (parentId는 그 iframe을 품은 대상) */
export type FrameTarget = { id: string; parentId: string; socket: string };

type DomNode = {
  nodeId?: number;
  backendNodeId?: number;
  nodeName?: string;
  frameId?: string;
  documentURL?: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
};

/** 접근성 트리의 노드 (queryAXTree의 답) */
type AxNode = { ignored?: boolean; backendDOMNodeId?: number; name?: { value?: unknown } };

// 탭 안의 문서 하나 (2026-11-30, iframe 안 버튼): 메인 문서 · 같은 출처 iframe의 문서(같은 연결의 contentDocument) ·
// 다른 출처 iframe(OOPIF)의 문서(그 대상에 따로 붙은 연결). 버튼 찾기 · 화면의 글자 · 누를 자리가 모두 프레임마다다.
// 접근성 트리 찾기(queryAXTree)는 문서 하나 안만 보므로 프레임마다 따로 묻는다.
// 누를 자리는 탭 화면 기준이다: 프레임 안의 자리에 그 프레임을 품은 iframe 칸의 자리를 위로 거슬러 더한다
// (마우스 이벤트는 메인 연결로 보내고 브라우저가 OOPIF로 넘긴다).
export class FrameScope {
  /** 접근성 트리 찾기의 답 기한: 넘으면 그 프레임은 DOM으로 찾는다 */
  static readonly AX_MS = 3_000;

  constructor(
    readonly session: DevToolsSession,
    readonly docNodeId: number,
    /** 프레임의 주소 (메인이면 탭의 주소) */
    readonly url: string,
    /** 그 프레임을 품은 iframe의 name 또는 id (메인이면 '') */
    readonly name: string,
    readonly parent: FrameScope | null,
    /** 부모 문서 안의 iframe 칸 (부모 연결의 backendNodeId) */
    readonly owner: number | null,
  ) {}

  get main(): boolean {
    return this.parent === null;
  }

  get origin(): string {
    try {
      return new URL(this.url).origin;
    } catch {
      return '';
    }
  }

  /** AI가 적은 frame과 맞는가: iframe의 name · id, 프레임 주소의 경로(/로 시작), 또는 주소 그대로 */
  matches(frame: string): boolean {
    if (this.main) return false;
    if (this.name === frame) return true;
    try {
      const u = new URL(this.url);
      return frame.startsWith('/') ? u.pathname === frame : this.url.split('#')[0] === frame;
    } catch {
      return false;
    }
  }

  /**
   * 역할 + 이름이 같은 노드 (보이지 않게 뺀 것 제외). 이름으로 못 찾으면(파일 칸) 역할로 찾아 이름을 맞춘다.
   * 접근성 트리가 답하지 않으면(다른 출처 iframe 안에 iframe이 둘 이상일 때 Chromium의 queryAXTree가 멈춘다,
   * 2026-12-04 네이버 지도) 이 프레임만 DOM에서 역할 · 이름으로 찾는다
   */
  async query(role: string, name: string): Promise<number[]> {
    try {
      return await this.axQuery(role, name);
    } catch {
      return this.domQuery(role, name);
    }
  }

  private async axQuery(role: string, name: string): Promise<number[]> {
    const ask = async (accessibleName?: string) => {
      const tree = await this.session.send(
        'Accessibility.queryAXTree',
        { nodeId: this.docNodeId, accessibleName, role },
        FrameScope.AX_MS,
      );
      return ((tree.nodes ?? []) as AxNode[])
        .filter(
          (n) =>
            !n.ignored &&
            typeof n.backendDOMNodeId === 'number' &&
            String(n.name?.value ?? '').trim() === name,
        )
        .map((n) => n.backendDOMNodeId as number);
    };
    const named = await ask(name);
    return named.length > 0 ? named : ask();
  }

  /** 접근성 트리를 못 쓸 때: 역할의 요소들 가운데 보이는 이름이 같은 것 (문서 순서) */
  private async domQuery(role: string, name: string): Promise<number[]> {
    const found = await this.session.send('DOM.querySelectorAll', {
      nodeId: this.docNodeId,
      selector: DomRoles.selector(role),
    });
    const out: number[] = [];
    for (const nodeId of (found.nodeIds ?? []) as number[]) {
      const described = await this.session.send('DOM.describeNode', { nodeId });
      const backend = (described.node as { backendNodeId?: number } | undefined)?.backendNodeId;
      if (typeof backend !== 'number') continue;
      const label = await this.callOn<string>(backend, DomRoles.NAME);
      if (label !== null && label === name) out.push(backend);
    }
    return out;
  }

  /** 노드 하나에서 함수를 돌려 값을 받는다 (this가 그 요소). 풀지 못하면 null */
  async callOn<T>(backendNodeId: number, fn: string): Promise<T | null> {
    const resolved = await this.session.send('DOM.resolveNode', { backendNodeId });
    const objectId = (resolved.object as { objectId?: string } | undefined)?.objectId;
    if (!objectId) return null;
    const out = await this.session.send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: fn,
      returnByValue: true,
    });
    return ((out.result as { value?: T } | undefined)?.value ?? null) as T | null;
  }

  /** 이 문서에서 식 하나를 돌린다: 식 안의 document가 이 프레임의 문서다 */
  async evaluate<T>(expression: string): Promise<T | null> {
    const resolved = await this.session.send('DOM.resolveNode', { nodeId: this.docNodeId });
    const objectId = (resolved.object as { objectId?: string } | undefined)?.objectId;
    if (!objectId) return null;
    const out = await this.session.send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: `function () { const document = this; return ${expression}; }`,
      returnByValue: true,
    });
    return ((out.result as { value?: T } | undefined)?.value ?? null) as T | null;
  }

  /** 이 프레임의 (0, 0)이 탭 화면에서 어디인가: 위의 iframe 칸들의 내용 자리를 더한다 */
  async offset(): Promise<{ x: number; y: number }> {
    if (this.parent === null || this.owner === null) return { x: 0, y: 0 };
    const base = await this.parent.offset();
    const at = await this.parent.callOn<{ x: number; y: number }>(
      this.owner,
      `function () {
        const r = this.getBoundingClientRect();
        const cs = getComputedStyle(this);
        return { x: r.left + this.clientLeft + parseFloat(cs.paddingLeft || '0'), y: r.top + this.clientTop + parseFloat(cs.paddingTop || '0') };
      }`,
    );
    return { x: base.x + (at?.x ?? 0), y: base.y + (at?.y ?? 0) };
  }
}

/** 탭 하나의 모든 문서. 다른 출처 iframe에 따로 붙은 연결은 close()로 닫는다 */
export class FrameScopes {
  /** 따라 들어가는 iframe의 깊이 (끝없이 품은 페이지 막기) */
  static readonly DEPTH = 5;

  private constructor(
    readonly list: readonly FrameScope[],
    private readonly opened: readonly DevToolsSession[],
  ) {}

  /** 탭의 연결(s)에서 시작해 모든 프레임의 문서를 모은다. targets는 그 브라우저의 OOPIF 대상들 */
  static async open(
    s: DevToolsSession,
    targets: readonly FrameTarget[],
    signal: AbortSignal,
  ): Promise<FrameScopes> {
    const list: FrameScope[] = [];
    const opened: DevToolsSession[] = [];
    try {
      const walk = async (
        session: DevToolsSession,
        doc: DomNode,
        parent: FrameScope | null,
        owner: number | null,
        name: string,
        depth: number,
      ): Promise<void> => {
        if (typeof doc.nodeId !== 'number') return;
        const scope = new FrameScope(
          session,
          doc.nodeId,
          doc.documentURL ?? '',
          name,
          parent,
          owner,
        );
        list.push(scope);
        if (depth >= FrameScopes.DEPTH) return;
        for (const frame of FrameScopes.frames(doc)) {
          const label = FrameScopes.label(frame);
          if (frame.contentDocument) {
            await walk(
              session,
              frame.contentDocument,
              scope,
              frame.backendNodeId ?? null,
              label,
              depth + 1,
            );
            continue;
          }
          const target = targets.find((t) => t.id === frame.frameId);
          if (!target) continue;
          const child = await DevToolsSession.open(target.socket, signal);
          opened.push(child);
          const root = (await child.send('DOM.getDocument', { depth: -1, pierce: true })).root;
          await walk(child, root as DomNode, scope, frame.backendNodeId ?? null, label, depth + 1);
        }
      };
      const root = (await s.send('DOM.getDocument', { depth: -1, pierce: true })).root;
      await walk(s, root as DomNode, null, null, '', 0);
      return new FrameScopes(list, opened);
    } catch (error) {
      for (const o of opened) o.close();
      throw error;
    }
  }

  get main(): FrameScope {
    return this.list[0] as FrameScope;
  }

  /** 모든 프레임에서 같은 식을 돌려 나온 글자를 잇는다 (읽지 못한 프레임은 건너뛴다) */
  async text(expression: string): Promise<string> {
    const parts: string[] = [];
    for (const scope of this.list) {
      const value = await scope.evaluate<unknown>(expression).catch(() => null);
      if (typeof value === 'string' && value) parts.push(value);
    }
    return parts.join('\n');
  }

  close(): void {
    for (const o of this.opened) o.close();
  }

  /** 문서 안의 iframe · frame 칸 (다른 iframe의 문서 안으로는 들어가지 않는다: 그것은 그 프레임의 몫) */
  private static frames(doc: DomNode): DomNode[] {
    const out: DomNode[] = [];
    const visit = (n: DomNode) => {
      if ((n.nodeName === 'IFRAME' || n.nodeName === 'FRAME') && (n.contentDocument || n.frameId)) {
        out.push(n);
        return;
      }
      for (const c of n.children ?? []) visit(c);
      for (const c of n.shadowRoots ?? []) visit(c);
    };
    for (const c of doc.children ?? []) visit(c);
    return out;
  }

  /** iframe 칸의 name, 없으면 id */
  private static label(frame: DomNode): string {
    const a = frame.attributes ?? [];
    const get = (key: string) => {
      const i = a.indexOf(key);
      return i >= 0 && i % 2 === 0 ? (a[i + 1] ?? '') : '';
    };
    return get('name') || get('id');
  }
}
