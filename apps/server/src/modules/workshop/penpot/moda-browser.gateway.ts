import { lookup } from 'node:dns/promises';
import { BaseGateway, ExternalFailure } from '../../platform';

/** Moda가 Penpot에 들어가 받은 것. MCP 키가 null이면 그 Penpot에는 MCP가 없다 (2.19보다 옛 판) */
export interface ModaPenpotLogin {
  readonly profileId: string;
  readonly token: string;
  readonly mcpKey: string | null;
}

/** CDP 명령 하나 (세션이 있으면 그 탭에) */
type Send = (
  method: string,
  params?: Record<string, unknown>,
  sessionId?: string,
) => Promise<Record<string, unknown>>;

// 서버 브라우저로 Moda 에이전트를 Penpot에 로그인시키는 길 (docs/작업장.md 14.7, W3f-0). AI 없이 서버가 CDP로만 한다.
// 사람의 쿠키 · 로그인이 섞이지 않게 새 브라우저 컨텍스트(시크릿 창과 같다)를 만들어 쓰고 버린다:
//   Penpot에서 OIDC 로그인 시작(POST /api/auth/oidc) → 받은 Moida 승인 주소에 로그인 표를 붙여 연다 → Penpot으로 돌아오면
//   그 페이지 안에서 Penpot RPC로 프로필 · 접근 토큰 · MCP 키를 만든다. 토큰은 서버 메모리로만 돌아온다 (기록 · 오류 문구에 없음).
// 조종 중계는 browser-tabs와 같은 곳 (browser 망의 9223, docs/브라우저.md 3장). Chrome은 Host가 이름이면 거절해 IP로 푼다
export class ModaBrowserGateway extends BaseGateway {
  /** Penpot으로 돌아와 로그인될 때까지 기다리는 시간 */
  private static readonly LOGIN_MS = 45_000;
  private static readonly STEP_MS = 1_000;
  protected readonly name = '서버 브라우저';
  protected override readonly timeoutMs = 75_000;
  /** Moda 탭 (W3f-1): 오래 두는 컨텍스트 · 탭, 열어 둔 파일 주소. 이 프로세스 메모리에만 */
  private design: { contextId: string; targetId: string; url: string } | null = null;

  constructor(
    /** 조종 중계의 이름 (compose 서비스 이름). 시험은 쓰지 않는다 */
    private readonly host = 'browser',
    private readonly port = 9223,
  ) {
    super();
  }

  /** 서버 브라우저가 이 서버와 같은 망에서 켜져 있는가 */
  async reachable(): Promise<boolean> {
    try {
      const res = await fetch(`http://${await this.base()}/json/version`, {
        signal: AbortSignal.timeout(3_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /** 새 컨텍스트에서 Penpot에 Moda로 로그인해 토큰 · MCP 키를 만든다. ticketed는 받은 승인 주소에 로그인 표를 붙인다 */
  login(penpot: string, ticketed: (authorizeUrl: string) => string): Promise<ModaPenpotLogin> {
    return this.call((signal) =>
      this.browser(signal, async (send) => {
        const { browserContextId } = await send('Target.createBrowserContext', {
          disposeOnDetach: true,
        });
        try {
          const [tab, , profileId] = await this.signIn(
            send,
            String(browserContextId),
            penpot,
            ticketed,
          );
          const token = await tab(
            ModaBrowserGateway.rpc('create-access-token', { name: 'Moida · Moda 에이전트' }),
          );
          const mcp = await tab(
            ModaBrowserGateway.rpc('create-access-token', { name: 'Moida MCP', type: 'mcp' }),
          ).catch(() => null);
          const current = await tab(ModaBrowserGateway.rpc('get-current-mcp-token', {})).catch(
            () => null,
          );
          // 파일을 열면 MCP 플러그인이 저절로 붙게 (Penpot 2.19의 프로필 설정 mcp-enabled)
          if (current)
            await tab(
              ModaBrowserGateway.rpc('update-profile-props', { props: { mcpEnabled: true } }),
            );
          if (typeof token.token !== 'string')
            throw new ExternalFailure('Penpot 접근 토큰을 만들지 못했어요');
          return {
            profileId,
            token: token.token,
            mcpKey: current && typeof mcp?.token === 'string' ? mcp.token : null,
          };
        } finally {
          await send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
        }
      }),
    );
  }

  /**
   * Moda 탭 (W3f-1): 오래 두는 컨텍스트 하나의 탭 하나에서 파일을 연다. 탭이 없거나 닫혔으면 다시 로그인해 만든다.
   * 파일을 열면 Penpot이 Moda의 MCP 플러그인을 붙인다 (mcp-enabled). 한 번에 하나의 파일만: 부르는 쪽이 줄을 세운다.
   * 새로 열었으면 true (플러그인이 붙기를 기다려야 한다)
   */
  openDesign(
    penpot: string,
    fileUrl: string,
    ticketed: (authorizeUrl: string) => string,
  ): Promise<boolean> {
    return this.call((signal) =>
      this.browser(signal, async (send) => {
        const targets = (await send('Target.getTargets')).targetInfos as { targetId: string }[];
        const kept = this.design && targets.some((t) => t.targetId === this.design?.targetId);
        if (!kept) {
          if (this.design)
            await send('Target.disposeBrowserContext', {
              browserContextId: this.design.contextId,
            }).catch(() => undefined);
          this.design = null;
          const { browserContextId } = await send('Target.createBrowserContext', {
            disposeOnDetach: false,
          });
          const [, targetId] = await this.signIn(send, String(browserContextId), penpot, ticketed);
          this.design = { contextId: String(browserContextId), targetId, url: '' };
        }
        const design = this.design;
        if (!design) return false;
        if (design.url === fileUrl) return false;
        const { sessionId } = await send('Target.attachToTarget', {
          targetId: design.targetId,
          flatten: true,
        });
        await send('Page.navigate', { url: fileUrl }, String(sessionId));
        // 해시만 바뀌면 다시 읽지 않아 플러그인이 붙지 않는다: 늘 새로 읽는다
        await send('Page.reload', { ignoreCache: false }, String(sessionId));
        design.url = fileUrl;
        return true;
      }),
    );
  }

  /** 컨텍스트에 탭을 만들어 Penpot에 Moda로 로그인한다 → [탭에서 식 돌리기, 탭 id, 프로필 id] */
  private async signIn(
    send: Send,
    browserContextId: string,
    penpot: string,
    ticketed: (authorizeUrl: string) => string,
  ): Promise<[(e: string) => Promise<Record<string, unknown>>, string, string]> {
    const { targetId } = await send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const tab = (expression: string) =>
      ModaBrowserGateway.evaluate(send, String(sessionId), expression);
    const go = (url: string) => send('Page.navigate', { url }, String(sessionId));
    await go(`${penpot}/`);
    await ModaBrowserGateway.settle(tab, penpot);
    const start = await tab(ModaBrowserGateway.rpcCall('/api/auth/oidc', { provider: 'oidc' }));
    const authorize = String(start.redirectUri ?? start['redirect-uri'] ?? '');
    if (!authorize.startsWith('http'))
      throw new ExternalFailure('Penpot이 OIDC 로그인을 열지 않았어요 (OIDC 설정을 봐 주세요)');
    await go(ticketed(authorize));
    return [tab, String(targetId), await ModaBrowserGateway.waitProfile(tab, penpot)];
  }

  /** Penpot 페이지가 그 출처로 열릴 때까지 */
  private static async settle(
    tab: (e: string) => Promise<Record<string, unknown>>,
    penpot: string,
  ): Promise<void> {
    const until = Date.now() + 15_000;
    while (Date.now() < until) {
      const at = await tab('({ origin: location.origin, ready: document.readyState })');
      if (at.origin === penpot && at.ready !== 'loading') return;
      await ModaBrowserGateway.pause();
    }
    throw new ExternalFailure('서버 브라우저가 Penpot을 열지 못했어요');
  }

  /** Penpot으로 돌아와 Moda로 로그인될 때까지 기다려 프로필 id */
  private static async waitProfile(
    tab: (e: string) => Promise<Record<string, unknown>>,
    penpot: string,
  ): Promise<string> {
    const until = Date.now() + ModaBrowserGateway.LOGIN_MS;
    while (Date.now() < until) {
      await ModaBrowserGateway.pause();
      const at = await tab('({ origin: location.origin })').catch(() => ({}));
      if ((at as { origin?: unknown }).origin !== penpot) continue;
      const me = await tab(ModaBrowserGateway.rpc('get-profile', {})).catch(() => ({}));
      const id = String((me as { id?: unknown }).id ?? '');
      if (/^[0-9a-f-]{36}$/.test(id) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) return id;
    }
    throw new ExternalFailure('Penpot 로그인이 끝나지 않았어요 (OIDC · 사이트 주소를 봐 주세요)');
  }

  private static pause(): Promise<void> {
    return new Promise((done) => setTimeout(done, ModaBrowserGateway.STEP_MS));
  }

  /** 페이지 안에서 Penpot RPC (그 페이지의 로그인 쿠키로) */
  private static rpc(method: string, body: object): string {
    return ModaBrowserGateway.rpcCall(`/api/main/methods/${method}`, body);
  }

  private static rpcCall(path: string, body: object): string {
    return `fetch(${JSON.stringify(path)}, { method: 'POST', credentials: 'include',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: ${JSON.stringify(JSON.stringify(body))} })
      .then(async (r) => { const t = await r.text(); if (!r.ok) throw new Error('답 코드 ' + r.status); return t ? JSON.parse(t) : {}; })`;
  }

  /** 탭에서 식을 돌려 값(객체)을 받는다. 페이지의 오류 문구는 싣지 않는다 (주소 · 토큰이 담길 수 있다) */
  private static async evaluate(
    send: Send,
    sessionId: string,
    expression: string,
  ): Promise<Record<string, unknown>> {
    const out = await send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      sessionId,
    );
    if (out.exceptionDetails) throw new ExternalFailure('Penpot 페이지에서 실패했어요');
    const value = (out.result as { value?: unknown } | undefined)?.value;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  }

  /** 브라우저 전체에 CDP로 붙어 use를 돌리고 닫는다 (탭은 flatten 세션으로) */
  private async browser<T>(signal: AbortSignal, use: (send: Send) => Promise<T>): Promise<T> {
    const base = await this.base();
    const version = (await (await fetch(`http://${base}/json/version`, { signal })).json()) as {
      webSocketDebuggerUrl?: unknown;
    };
    const path = new URL(String(version.webSocketDebuggerUrl ?? '')).pathname;
    if (!path.startsWith('/devtools/browser/'))
      throw new ExternalFailure('서버 브라우저의 조종 주소를 받지 못했어요');
    const socket = new WebSocket(`ws://${base}${path}`);
    const waiting = new Map<
      number,
      { ok: (v: Record<string, unknown>) => void; no: (e: Error) => void }
    >();
    let next = 0;
    const failAll = (e: Error) => {
      for (const w of waiting.values()) w.no(e);
      waiting.clear();
    };
    socket.onmessage = (m) => {
      const msg = JSON.parse(String(m.data)) as {
        id?: number;
        result?: Record<string, unknown>;
        error?: { message?: string };
      };
      const w = msg.id === undefined ? undefined : waiting.get(msg.id);
      if (!w || msg.id === undefined) return;
      waiting.delete(msg.id);
      if (msg.error) w.no(new ExternalFailure(`서버 브라우저: ${msg.error.message ?? '실패'}`));
      else w.ok(msg.result ?? {});
    };
    socket.onclose = () => failAll(new ExternalFailure('서버 브라우저 연결이 끊겼어요'));
    signal.addEventListener('abort', () => socket.close());
    await new Promise<void>((ok, no) => {
      socket.onopen = () => ok();
      socket.onerror = () => no(new ExternalFailure('서버 브라우저에 붙지 못했어요'));
    });
    const send: Send = (method, params = {}, sessionId) =>
      new Promise((ok, no) => {
        next += 1;
        waiting.set(next, { ok, no });
        socket.send(
          JSON.stringify({ id: next, method, params, ...(sessionId ? { sessionId } : {}) }),
        );
      });
    try {
      return await use(send);
    } finally {
      socket.close();
    }
  }

  /** 중계의 주소. Chrome의 Host 검사를 지나려고 이름을 IP로 푼다 */
  private async base(): Promise<string> {
    try {
      const { address } = await lookup(this.host, { family: 4 });
      return `${address}:${this.port}`;
    } catch {
      throw new ExternalFailure('서버 브라우저가 꺼져 있거나 이 서버와 같은 망에 없어요');
    }
  }
}
