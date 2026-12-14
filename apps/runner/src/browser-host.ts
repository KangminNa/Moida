import { BrowserUnavailable, DevToolsSession } from './browser-tabs';
import { type BrowserCookie, JobCookies } from './job-cookies';

/** /json/list의 탭 하나 (관문이 걸러 보여 준다) */
export type ListedTarget = { id?: string; type?: string; url?: string } & Record<string, unknown>;

// 러너의 믿는 브라우저 연결 하나 (2026-11-30, 브라우저 설계 3번 A단계). 러너 안에서 AI 없이 하는 일이
// 브라우저 단위 CDP 연결을 저마다 새로 열지 않고 이 연결 하나를 함께 쓴다. 끊기면(브라우저가 다시 뜸) 다음에 쓸 때 다시 붙는다.
// 지금 쓰는 곳: 일 전용 CDP 관문(CdpGate: 주소 · 탭 목록), 끝난 일의 탭 닫기(JobTabs), 사이트 일의 첫 탭 열기(BrowseStage).
// 탭 단위 연결(/devtools/page/<id>: 확인 로드 · 요청 기록 · 버튼 붙잡기 · 누르기 · 로그인 칸 · 탭 읽기)은 그 탭에만 붙어
// 다른 탭을 기다리지 않아 그대로 둔다.
export class BrowserHost {
  /** 연결 하나를 여는 데 쓰는 시간 */
  static readonly CONNECT_MS = 5_000;
  private session: DevToolsSession | null = null;
  private opening: Promise<DevToolsSession> | null = null;
  /** 일마다 만든 컨텍스트 (2026-12-06 B5). 탭이 다 닫히면 다음 일을 열 때 치운다. 러너가 다시 뜨면 잊는다 */
  private readonly made = new Set<string>();

  constructor(
    /** CDP 주소 (예: http://127.0.0.1:9222) */
    readonly endpoint: string,
  ) {}

  /** 브라우저의 /json/version (관문이 웹소켓 주소만 바꿔 돌려준다) */
  async version(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return (await this.get('/json/version', signal)) as Record<string, unknown>;
  }

  async list(signal?: AbortSignal): Promise<ListedTarget[]> {
    const list = await this.get('/json/list', signal);
    return Array.isArray(list) ? (list as ListedTarget[]) : [];
  }

  /** 브라우저 단위 웹소켓 주소 (브라우저가 알려 준 그대로) */
  async socketUrl(signal?: AbortSignal): Promise<string> {
    const info = await this.version(signal);
    if (typeof info.webSocketDebuggerUrl !== 'string')
      throw new BrowserUnavailable('브라우저의 답에 연결 주소가 없어요');
    return info.webSocketDebuggerUrl;
  }

  /** 믿는 연결로 명령 하나 (끊겼으면 다시 붙어서) */
  async send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    const session = await this.connect();
    return session.send(method, params);
  }

  /** 일의 페이지 id: 로그인된 프로필(기본 컨텍스트)과 러너가 일마다 만든 컨텍스트의 페이지 (끝난 일의 탭 닫기) */
  async pages(): Promise<Set<string>> {
    const { targetInfos } = (await this.send('Target.getTargets')) as {
      targetInfos?: { targetId?: string; type?: string; browserContextId?: string }[];
    };
    const { browserContextIds } = (await this.send('Target.getBrowserContexts')) as {
      browserContextIds?: string[];
    };
    const others = new Set((browserContextIds ?? []).filter((id) => !this.made.has(id)));
    return new Set(
      (targetInfos ?? [])
        .filter((t) => t.type === 'page' && t.targetId && !others.has(t.browserContextId ?? ''))
        .map((t) => String(t.targetId)),
    );
  }

  /**
   * 로그인된 프로필에 탭을 연다. 그 탭의 id. 앞으로 연다: 뒤의 탭은 그리지 않아 화면 찍기가 답하지 않는다
   * (`/json/new`와 같다, 실제 Chromium에서 로그인 화면 찍기가 30초 멈췄다)
   */
  async openTab(url = 'about:blank', context: string | null = null): Promise<string> {
    const { targetId } = await this.send('Target.createTarget', {
      url,
      ...(context ? { browserContextId: context } : {}),
    });
    if (typeof targetId !== 'string') throw new BrowserUnavailable('탭을 열지 못했어요');
    return targetId;
  }

  /**
   * 일 하나의 탭 (2026-12-06 B5): 새 브라우저 컨텍스트를 만들고 로그인된 프로필의 쿠키 가운데 허용 출처의 것만 넣은 뒤
   * 그 안에 빈 탭을 연다. 다른 사이트의 로그인 · 저장소는 이 컨텍스트에 없다. 쿠키 값은 이 연결 안에서만 오간다
   */
  async openJobTab(origins: readonly string[]): Promise<{ targetId: string; contextId: string }> {
    await this.sweep();
    const { browserContextId } = await this.send('Target.createBrowserContext', {
      disposeOnDetach: false,
    });
    if (typeof browserContextId !== 'string')
      throw new BrowserUnavailable('컨텍스트를 만들지 못했어요');
    this.made.add(browserContextId);
    const { cookies } = (await this.send('Storage.getCookies')) as { cookies?: BrowserCookie[] };
    const carried = JobCookies.pick(cookies ?? [], origins);
    if (carried.length > 0)
      await this.send('Storage.setCookies', { cookies: carried, browserContextId });
    const { targetId } = await this.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    });
    if (typeof targetId !== 'string') throw new BrowserUnavailable('탭을 열지 못했어요');
    return { targetId, contextId: browserContextId };
  }

  /**
   * 일의 컨텍스트 탭에서 로그인했으면 그 출처의 쿠키를 로그인된 프로필(기본 컨텍스트)로 옮긴다 (로그인 카드, 2026-12-14).
   * 일의 컨텍스트는 일이 끝나면 치워지고 다음 일은 프로필에서 쿠키를 받으므로, 옮기지 않으면 같은 작업이 다시 로그인 화면을 만난다.
   * 옮긴 쿠키 수 (기본 컨텍스트의 탭이면 0)
   */
  async keepLogin(targetId: string, origins: readonly string[]): Promise<number> {
    const context = await this.contextOf(targetId);
    if (!context) return 0;
    const { cookies } = (await this.send('Storage.getCookies', {
      browserContextId: context,
    })) as { cookies?: BrowserCookie[] };
    const carried = JobCookies.pick(cookies ?? [], origins);
    if (carried.length > 0) await this.send('Storage.setCookies', { cookies: carried });
    return carried.length;
  }

  /** 러너가 만든 일의 컨텍스트에 있는 탭이면 그 컨텍스트 (이어 가는 탭, 아니면 null) */
  async contextOf(targetId: string): Promise<string | null> {
    try {
      const { targetInfo } = (await this.send('Target.getTargetInfo', { targetId })) as {
        targetInfo?: { browserContextId?: string };
      };
      const id = targetInfo?.browserContextId;
      return id && this.made.has(id) ? id : null;
    } catch {
      return null;
    }
  }

  /** 탭이 하나도 남지 않은 일의 컨텍스트를 지운다 */
  private async sweep(): Promise<void> {
    if (this.made.size === 0) return;
    const { targetInfos } = (await this.send('Target.getTargets')) as {
      targetInfos?: { browserContextId?: string }[];
    };
    const used = new Set((targetInfos ?? []).map((t) => t.browserContextId));
    for (const id of [...this.made]) {
      if (used.has(id)) continue;
      this.made.delete(id);
      await this.send('Target.disposeBrowserContext', { browserContextId: id }).catch(() => {});
    }
  }

  /** 탭을 닫는다. 닫았으면 true (이미 없으면 false) */
  async closeTab(targetId: string): Promise<boolean> {
    try {
      const { success } = await this.send('Target.closeTarget', { targetId });
      return success !== false;
    } catch (error) {
      if (error instanceof BrowserUnavailable) throw error;
      return false;
    }
  }

  close(): void {
    this.session?.close();
    this.session = null;
  }

  private async connect(): Promise<DevToolsSession> {
    if (this.session?.open) return this.session;
    this.session = null;
    this.opening ??= (async () => {
      try {
        const signal = AbortSignal.timeout(BrowserHost.CONNECT_MS);
        const session = await DevToolsSession.open(await this.socketUrl(signal), signal);
        this.session = session;
        return session;
      } finally {
        this.opening = null;
      }
    })();
    return this.opening;
  }

  private async get(path: string, signal?: AbortSignal): Promise<unknown> {
    let res: Response;
    try {
      res = await fetch(`${this.endpoint}${path}`, {
        signal: signal ?? AbortSignal.timeout(BrowserHost.CONNECT_MS),
      });
    } catch (error) {
      throw new BrowserUnavailable(
        `브라우저(${this.endpoint})에 닿지 못했어요: ${(error as Error).message}`,
      );
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new BrowserUnavailable(`브라우저가 ${res.status}로 답했어요`);
    }
    return res.json().catch(() => null);
  }
}
