import { BrowserUnavailable, DevToolsSession } from './browser-tabs';
import type { DownloadPlace } from './cdp-downloads';
import { type BrowserCookie, JobCookies } from './job-cookies';
import { LoginTabs } from './login-tabs';
import { SiteRoute } from './site-route';
import { SiteRoutes } from './site-routes';

/** /json/list의 탭 하나 (관문이 걸러 보여 준다) */
/** 브라우저가 아는 대상 하나 (Target.getTargets) */
export type KnownTarget = {
  targetId?: string;
  type?: string;
  openerId?: string;
  browserContextId?: string;
};

export type ListedTarget = { id?: string; type?: string; url?: string } & Record<string, unknown>;

// 러너의 믿는 브라우저 연결 하나 (2026-11-30, 브라우저 설계 3번 A단계). 러너 안에서 AI 없이 하는 일이
// 브라우저 단위 CDP 연결을 저마다 새로 열지 않고 이 연결 하나를 함께 쓴다. 끊기면(브라우저가 다시 뜸) 다음에 쓸 때 다시 붙는다.
// 지금 쓰는 곳: 일 전용 CDP 관문(CdpGate: 주소 · 탭 목록), 끝난 일의 탭 닫기(JobTabs), 사이트 일의 첫 탭 열기(BrowseStage).
// 탭 단위 연결(/devtools/page/<id>: 확인 로드 · 요청 기록 · 버튼 붙잡기 · 누르기 · 로그인 칸 · 탭 읽기)은 그 탭에만 붙어
// 다른 탭을 기다리지 않아 그대로 둔다.
export class BrowserHost {
  /** 연결 하나를 여는 데 쓰는 시간 */
  static readonly CONNECT_MS = 5_000;
  /** Chrome이 localhost를 프록시 없이 보내는 것을 끈다 */
  static readonly NO_BYPASS = '<-loopback>';
  private session: DevToolsSession | null = null;
  private opening: Promise<DevToolsSession> | null = null;
  /** 일마다 만든 컨텍스트와 그 나가는 길 (2026-12-06 B5 · 2026-12-25). 탭이 다 닫히면 다음 일을 열 때 치운다 */
  private readonly made: SiteRoutes;
  /** 만들었지만 아직 탭을 열지 않은 컨텍스트. 치우지 않는다 (sweep) */
  private readonly making = new Set<string>();
  /** 앞 러너가 남긴 컨텍스트를 이었는가 (처음 붙을 때 한 번) */
  private restored = false;
  /** 로그인하는 탭 (AI가 닿지 않은 탭) */
  readonly logins = new LoginTabs(this);

  constructor(
    /** CDP 주소 (예: http://127.0.0.1:9222) */
    readonly endpoint: string,
    /** 내려받기 폴더: 일의 나가는 길을 여기에 적어 둔다 (SiteRoutes) */
    downloads: DownloadPlace | null = null,
  ) {
    this.made = new SiteRoutes(SiteRoutes.fileIn(downloads));
  }

  /** 앞 러너가 남긴 탭을 잇는다 (러너가 뜰 때. 브라우저가 없으면 다음에 붙을 때) */
  async wake(): Promise<void> {
    await this.connect().catch(() => undefined);
  }

  async targets(): Promise<KnownTarget[]> {
    const { targetInfos } = (await this.send('Target.getTargets')) as {
      targetInfos?: KnownTarget[];
    };
    return targetInfos ?? [];
  }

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
    const targets = await this.targets();
    const { browserContextIds } = (await this.send('Target.getBrowserContexts')) as {
      browserContextIds?: string[];
    };
    const others = new Set((browserContextIds ?? []).filter((id) => !this.made.has(id)));
    return new Set(
      targets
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
   * 그 안에 빈 탭을 연다. 다른 사이트의 로그인 · 저장소는 이 컨텍스트에 없다. 쿠키 값은 이 연결 안에서만 오간다.
   * 이 컨텍스트는 허용 출처만 여는 프록시(SiteRoute)로만 나간다
   */
  async openJobTab(origins: readonly string[]): Promise<{ targetId: string; contextId: string }> {
    await this.sweep();
    const route = await SiteRoute.open(origins);
    let browserContextId: unknown;
    try {
      ({ browserContextId } = await this.send('Target.createBrowserContext', {
        disposeOnDetach: false,
        proxyServer: route.url,
        proxyBypassList: BrowserHost.NO_BYPASS,
      }));
      if (typeof browserContextId !== 'string')
        throw new BrowserUnavailable('컨텍스트를 만들지 못했어요');
    } catch (error) {
      await route.close();
      throw error;
    }
    this.making.add(browserContextId);
    try {
      await this.made.add(browserContextId, route);
      return { targetId: await this.fill(browserContextId, origins), contextId: browserContextId };
    } finally {
      this.making.delete(browserContextId);
    }
  }

  /** 새 컨텍스트에 허용 출처의 쿠키를 넣고 빈 탭을 연다 */
  private async fill(browserContextId: string, origins: readonly string[]): Promise<string> {
    const { cookies } = (await this.send('Storage.getCookies')) as { cookies?: BrowserCookie[] };
    const carried = JobCookies.pick(cookies ?? [], origins);
    await this.carry(carried, browserContextId);
    const { targetId } = await this.send('Target.createTarget', {
      url: 'about:blank',
      browserContextId,
    });
    if (typeof targetId !== 'string') throw new BrowserUnavailable('탭을 열지 못했어요');
    return targetId;
  }

  /** 쿠키를 넣는다. 브라우저가 하나를 거절하면 모두 들어가지 않으므로, 그때는 하나씩 넣고 거절된 것만 뺀다 */
  private async carry(cookies: readonly object[], browserContextId: string): Promise<void> {
    if (cookies.length === 0) return;
    try {
      await this.send('Storage.setCookies', { cookies, browserContextId });
    } catch (error) {
      if (error instanceof BrowserUnavailable) throw error;
      for (const cookie of cookies)
        await this.send('Storage.setCookies', { cookies: [cookie], browserContextId }).catch(
          () => undefined,
        );
    }
  }

  /** 그 컨텍스트의 나가는 길 (일의 컨텍스트가 아니면 null) */
  routeOf(contextId: string): SiteRoute | null {
    return this.made.get(contextId);
  }

  /** 이어 가는 일: 그 컨텍스트를 다시 허용 출처만으로 */
  async narrow(contextId: string, origins: readonly string[]): Promise<void> {
    this.made.get(contextId)?.narrow(origins);
    await this.made.save();
  }

  /** 사람이 넘겨받은 탭: 결제 · 인증 회사의 화면도 열리게 (일의 컨텍스트가 아니면 아무것도 하지 않는다) */
  async widen(targetId: string): Promise<void> {
    const context = await this.contextOf(targetId);
    if (!context) return;
    this.made.get(context)?.widen();
    await this.made.save();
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

  /** 탭이 하나도 남지 않은 일의 컨텍스트를 지운다. 함께 시작한 다른 일이 아직 탭을 열지 않은 것은 둔다 */
  private async sweep(): Promise<void> {
    const old = this.made.ids.filter((id) => !this.making.has(id));
    if (old.length === 0) return;
    // Chrome에 딸린 확장의 작업자도 컨텍스트마다 떠서, 탭(page)만 센다
    const pages = (await this.targets()).filter((t) => t.type === 'page');
    const used = new Set(pages.map((t) => t.browserContextId));
    for (const id of old) {
      if (used.has(id)) continue;
      await this.send('Target.disposeBrowserContext', { browserContextId: id }).catch(() => {});
      await this.made.drop(id);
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
    void this.made.close();
  }

  private async connect(): Promise<DevToolsSession> {
    if (this.session?.open) return this.session;
    this.session = null;
    this.opening ??= (async () => {
      try {
        const signal = AbortSignal.timeout(BrowserHost.CONNECT_MS);
        const session = await DevToolsSession.open(await this.socketUrl(signal), signal);
        await this.restore(session);
        this.session = session;
        return session;
      } finally {
        this.opening = null;
      }
    })();
    return this.opening;
  }

  /** 앞 러너가 남긴 일의 컨텍스트를 잇는다. 잇지 못한 것은 치운다: 그 탭은 아무 데도 닿지 못한다 */
  private async restore(session: DevToolsSession): Promise<void> {
    if (this.restored) return;
    this.restored = true;
    const { browserContextIds } = (await session.send('Target.getBrowserContexts')) as {
      browserContextIds?: string[];
    };
    for (const id of await this.made.restore(browserContextIds ?? []))
      await session.send('Target.disposeBrowserContext', { browserContextId: id }).catch(() => {});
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
