import { BrowserUnavailable, DevToolsSession } from './browser-tabs';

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

  /** 로그인된 프로필(기본 컨텍스트)의 페이지 id */
  async pages(): Promise<Set<string>> {
    const { targetInfos } = (await this.send('Target.getTargets')) as {
      targetInfos?: { targetId?: string; type?: string; browserContextId?: string }[];
    };
    const { browserContextIds } = (await this.send('Target.getBrowserContexts')) as {
      browserContextIds?: string[];
    };
    const others = new Set(browserContextIds ?? []);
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
  async openTab(url = 'about:blank'): Promise<string> {
    const { targetId } = await this.send('Target.createTarget', { url });
    if (typeof targetId !== 'string') throw new BrowserUnavailable('탭을 열지 못했어요');
    return targetId;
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
