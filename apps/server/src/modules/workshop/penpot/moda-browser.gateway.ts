import { Conflict, ExternalFailure } from '../../platform';
import { type Send, ServerBrowserGateway } from '../server-browser.gateway';

/** Moda가 Penpot에 들어가 받은 것. MCP 키가 null이면 그 Penpot에는 MCP가 없다 (2.19보다 옛 판) */
export interface ModaPenpotLogin {
  readonly profileId: string;
  readonly token: string;
  readonly mcpKey: string | null;
}

// 서버 브라우저로 Moda 에이전트를 Penpot에 로그인시키는 길 (docs/작업장.md 14.7, W3f-0). AI 없이 서버가 CDP로만 한다.
// 사람의 쿠키 · 로그인이 섞이지 않게 새 브라우저 컨텍스트(시크릿 창과 같다)를 만들어 쓰고 버린다:
//   Penpot에서 OIDC 로그인 시작(POST /api/auth/oidc) → 받은 Moida 승인 주소에 로그인 표를 붙여 연다 → Penpot으로 돌아오면
//   그 페이지 안에서 Penpot RPC로 프로필 · 접근 토큰 · MCP 키를 만든다. 토큰은 서버 메모리로만 돌아온다 (기록 · 오류 문구에 없음).
// 조종 중계는 browser-tabs와 같은 곳 (browser 망의 9223, docs/브라우저.md 3장). Chrome은 Host가 이름이면 거절해 IP로 푼다
export class ModaBrowserGateway extends ServerBrowserGateway {
  /** Penpot으로 돌아와 로그인될 때까지 기다리는 시간 */
  private static readonly LOGIN_MS = 45_000;
  private static readonly STEP_MS = 1_000;
  protected override readonly timeoutMs = 75_000;
  /** Moda 탭 (W3f-1): 오래 두는 컨텍스트 · 탭, 열어 둔 파일 주소. 이 프로세스 메모리에만 */
  private design: { contextId: string; targetId: string; url: string } | null = null;
  /** Moda 탭 줄을 기다리는 가장 긴 시간 */
  private static readonly WAIT_MS = 60_000;
  private queue: Promise<unknown> = Promise.resolve();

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
   * 남겨 둔 탭이 목록에는 있는데 죽었으면(렌더러가 죽음 · 떨어짐, "Not attached to an active page") 그 컨텍스트를 버리고
   * 새로 로그인해 한 번만 다시 한다 (2026-12-07). 다시도 실패하면 처음 탭의 상태(종류 · 붙음 · 출처와 경로)를 오류에 싣는다.
   * 새로 열었으면 true (플러그인이 붙기를 기다려야 한다)
   */
  openDesign(
    penpot: string,
    fileUrl: string,
    ticketed: (authorizeUrl: string) => string,
  ): Promise<boolean> {
    return this.call((signal) =>
      this.browser(signal, async (send) => {
        const reused = this.design;
        try {
          return await this.show(send, penpot, fileUrl, ticketed);
        } catch (error) {
          if (!reused || !ModaBrowserGateway.tabFailed(error)) throw error;
          const was = await ModaBrowserGateway.tabState(send, reused.targetId);
          await this.forget(send);
          try {
            return await this.show(send, penpot, fileUrl, ticketed);
          } catch (again) {
            if (!(again instanceof ExternalFailure)) throw again;
            throw new ExternalFailure(`${again.message} (새로 열어도 실패, 처음 탭: ${was})`);
          }
        }
      }),
    );
  }

  /** 남은 Moda 탭(살아 있는 page일 때만)이나 새로 로그인한 탭에서 파일을 연다. 같은 파일이면 탭이 답하는지만 본다 */
  private async show(
    send: Send,
    penpot: string,
    fileUrl: string,
    ticketed: (authorizeUrl: string) => string,
  ): Promise<boolean> {
    const targets = (await send('Target.getTargets')).targetInfos as {
      targetId: string;
      type?: string;
    }[];
    const kept =
      this.design && targets.some((t) => t.targetId === this.design?.targetId && t.type === 'page');
    if (!kept) {
      await this.forget(send);
      const { browserContextId } = await send('Target.createBrowserContext', {
        disposeOnDetach: false,
      });
      const [, targetId] = await this.signIn(send, String(browserContextId), penpot, ticketed);
      this.design = { contextId: String(browserContextId), targetId, url: '' };
    }
    const design = this.design;
    if (!design) return false;
    const { sessionId } = await send('Target.attachToTarget', {
      targetId: design.targetId,
      flatten: true,
    });
    if (design.url === fileUrl) {
      await ModaBrowserGateway.evaluate(
        send,
        String(sessionId),
        '({ ready: document.readyState })',
      );
      return false;
    }
    await send('Page.navigate', { url: fileUrl }, String(sessionId));
    // 해시만 바뀌면 다시 읽지 않아 플러그인이 붙지 않는다: 늘 새로 읽는다
    await send('Page.reload', { ignoreCache: false }, String(sessionId));
    design.url = fileUrl;
    return true;
  }

  /** 다음 openDesign이 같은 파일이어도 새로 읽게 한다 (플러그인이 떨어졌을 때, DesignTabGateway) */
  reloadDesign(): void {
    if (this.design) this.design.url = '';
  }

  /** 남겨 둔 Moda 컨텍스트를 버린다 (없으면 그대로) */
  private async forget(send: Send): Promise<void> {
    const old = this.design;
    this.design = null;
    if (old)
      await send('Target.disposeBrowserContext', { browserContextId: old.contextId }).catch(
        () => undefined,
      );
  }

  /** 브라우저가 그 탭 · 세션의 명령을 거절했는가 (CDP 오류). 연결이 끊기거나 붙지 못한 것은 아니다 */
  private static tabFailed(error: unknown): boolean {
    return error instanceof ExternalFailure && error.message.startsWith('서버 브라우저: ');
  }

  /** 탭의 상태 한 줄: 종류 · 붙음 · 출처와 경로 (질의 문자열 · 해시에는 표 · id가 담겨 싣지 않는다) */
  private static async tabState(send: Send, targetId: string): Promise<string> {
    try {
      const { targetInfo } = (await send('Target.getTargetInfo', { targetId })) as {
        targetInfo?: { type?: string; attached?: boolean; url?: string };
      };
      if (!targetInfo) return '없음';
      let where = '알 수 없음';
      try {
        const u = new URL(String(targetInfo.url ?? ''));
        where = `${u.origin}${u.pathname}`;
      } catch {}
      return `종류 ${targetInfo.type ?? '?'} · 붙음 ${targetInfo.attached ? '예' : '아니오'} · ${where}`;
    } catch {
      return '없음';
    }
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
    let last = '';
    while (Date.now() < until) {
      await ModaBrowserGateway.pause();
      const at = (await tab(
        "({ origin: location.origin, path: location.pathname, error: new URLSearchParams(location.search).get('error') ?? '' })",
      ).catch(() => ({}))) as { origin?: unknown; path?: unknown; error?: unknown };
      last = `${String(at.origin ?? '')}${String(at.path ?? '')}`;
      if (at.origin !== penpot) continue;
      // Penpot은 콜백에서 거절하면 /?screen=auth-login&error=<코드>로 돌려보낸다: 기다리지 않고 그 코드를 싣는다
      const refused = ModaBrowserGateway.code(at.error);
      if (refused) throw new ExternalFailure(`Penpot이 Moda 로그인을 거절했어요 (${refused})`);
      const me = await tab(ModaBrowserGateway.rpc('get-profile', {})).catch(() => ({}));
      const id = String((me as { id?: unknown }).id ?? '');
      if (/^[0-9a-f-]{36}$/.test(id) && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id)) return id;
    }
    // 멈춘 곳은 출처 · 경로만 싣는다 (질의 문자열에는 코드 · 표가 담긴다)
    throw new ExternalFailure(`Penpot 로그인이 끝나지 않았어요 (멈춘 곳 ${last || '알 수 없음'})`);
  }

  /** Penpot의 오류 코드만 (영문 소문자 · 숫자 · -, 60자). 그 밖의 글자는 싣지 않는다 */
  private static code(value: unknown): string {
    const text = typeof value === 'string' ? value : '';
    return /^[a-z0-9-]{1,60}$/.test(text) ? text : '';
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

  /**
   * Moda 탭은 하나라 줄을 세운다 (디자인 도구 W3f-1 · 사본 적용 K2c가 함께). 한 프로세스 안, 60초 넘게 기다리면 409 design_busy
   */
  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const before = this.queue;
    let release = () => {};
    const mine = new Promise<void>((done) => {
      release = done;
    });
    this.queue = before.then(() => mine);
    let clock: NodeJS.Timeout | undefined;
    const timer = new Promise<false>((done) => {
      clock = setTimeout(() => done(false), ModaBrowserGateway.WAIT_MS);
    });
    const got = await Promise.race([before.then(() => true as const), timer]);
    clearTimeout(clock);
    if (!got) {
      void before.then(release);
      throw new Conflict('다른 디자인 일이 Penpot을 쓰고 있어요. 잠시 뒤 다시 해 주세요').because(
        'design_busy',
      );
    }
    try {
      return await work();
    } finally {
      release();
    }
  }
}
