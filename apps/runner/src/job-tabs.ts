import { BrowserUnavailable, DevToolsSession } from './browser-tabs';

/** 남겨 둔 탭 하나: 어느 작업이 언제 남겼는가 */
class KeptTab {
  constructor(
    readonly taskId: string,
    readonly at: number,
  ) {}
}

// 사이트 일이 연 탭의 수명 (2026-11-30, 운영에서 탭이 쌓여 Playwright MCP의 붙기가 30초를 넘겨 실패했다).
// Playwright MCP는 끝나도 탭을 닫지 않는다. 그래서 러너가 일이 끝날 때(성공 · 실패 · 시간 초과 · 취소 모두) 그 일이 연 탭을 닫는다.
//   "그 일이 연 탭" = 일을 시작할 때 없던, 로그인된 프로필(기본 컨텍스트)의 페이지. 둘러보기 · 탭 읽기의 빈 컨텍스트 탭은 건드리지 않는다.
//   승인을 기다리는 탭(붙잡은 클릭 · 누르기 계획 · 로그인)은 하나만 남기고 여기에 적어 둔다. 남긴 탭은
//     · 같은 작업이 다시 돌고 끝날 때 (승인 뒤 이어서 · 로그인 뒤 처음부터) 새로 남길 탭이 아니면 닫고
//     · 승인된 클릭을 눌러 결과 화면까지 끝나면 닫고 (ClickRunner, 결제 · 본인 인증 화면이나 바뀌어 누르지 않았으면 사람이 이어서 하도록 남긴다)
//     · 그 밖(거절 · 취소 · 러너가 모르는 끝)은 KEEP_MS가 지나면 다음 사이트 일이 끝날 때 닫는다
// 적어 둔 목록은 러너 메모리에만 있다 (러너가 다시 뜨면 그 전에 남긴 탭은 사람이 콘솔에서 닫는다).
export class JobTabs {
  /** 남긴 탭을 기다리는 가장 긴 시간 (넘으면 닫는다. 그 뒤 승인된 클릭은 탭이 없어 누르지 않는다) */
  static readonly KEEP_MS = 24 * 60 * 60 * 1000;
  /** 일이 끝날 때 탭을 닫는 데 쓰는 시간 */
  static readonly CLOSE_MS = 10_000;
  private readonly kept = new Map<string, KeptTab>();

  constructor(
    /** CDP 주소 (예: http://127.0.0.1:9222) */
    private readonly endpoint: string,
    private readonly now: () => number = Date.now,
  ) {}

  /** 로그인된 프로필(기본 컨텍스트)의 페이지 id */
  async pages(signal: AbortSignal): Promise<Set<string>> {
    const session = await DevToolsSession.open(await this.browserSocket(signal), signal);
    try {
      const { targetInfos } = (await session.send('Target.getTargets', {})) as {
        targetInfos?: { targetId?: string; type?: string; browserContextId?: string }[];
      };
      const { browserContextIds } = (await session.send('Target.getBrowserContexts', {})) as {
        browserContextIds?: string[];
      };
      const others = new Set(browserContextIds ?? []);
      return new Set(
        (targetInfos ?? [])
          .filter((t) => t.type === 'page' && t.targetId && !others.has(t.browserContextId ?? ''))
          .map((t) => String(t.targetId)),
      );
    } finally {
      session.close();
    }
  }

  /**
   * 일이 끝났다: 그 일이 연 탭(before에 없던 기본 컨텍스트 페이지)과 같은 작업이 앞서 남긴 탭, 오래 남은 탭을 닫는다.
   * keep(승인을 기다리는 탭)은 남기고 적어 둔다. 닫은 수를 돌려준다. 브라우저에 닿지 못하면 아무것도 닫지 않는다
   */
  async settle(
    taskId: string,
    before: ReadonlySet<string>,
    keep: string | null,
    signal: AbortSignal = AbortSignal.timeout(JobTabs.CLOSE_MS),
  ): Promise<number> {
    let open: Set<string>;
    try {
      open = await this.pages(signal);
    } catch (error) {
      if (error instanceof BrowserUnavailable) return 0;
      throw error;
    }
    const old = this.now() - JobTabs.KEEP_MS;
    const close = new Set([...open].filter((id) => !before.has(id) && !this.kept.has(id)));
    for (const [id, tab] of this.kept)
      if (tab.taskId === taskId || tab.at <= old) {
        this.kept.delete(id);
        if (open.has(id)) close.add(id);
      }
    if (keep !== null && open.has(keep)) {
      close.delete(keep);
      this.kept.set(keep, new KeptTab(taskId, this.now()));
    }
    let closed = 0;
    for (const id of close) if (await this.close(id, signal)) closed++;
    return closed;
  }

  /** 승인된 클릭이 끝났다: 결과 화면까지 끝났으면 닫고, 사람이 이어서 할 탭이면 목록에서만 뺀다 */
  async clicked(tabId: string, close: boolean, signal: AbortSignal): Promise<void> {
    this.kept.delete(tabId);
    if (close) await this.close(tabId, signal);
  }

  /** 남겨 둔 탭 (시험 · 상태 확인용) */
  keptTabs(): readonly string[] {
    return [...this.kept.keys()];
  }

  private async close(id: string, signal: AbortSignal): Promise<boolean> {
    try {
      const res = await fetch(`${this.endpoint}/json/close/${encodeURIComponent(id)}`, { signal });
      await res.body?.cancel();
      return res.ok;
    } catch {
      return false;
    }
  }

  /** 브라우저 단위 CDP 주소 (빈 방 BlankRoom과 같이 브라우저가 알려 준 주소 그대로) */
  private async browserSocket(signal: AbortSignal): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${this.endpoint}/json/version`, { signal });
    } catch (error) {
      throw new BrowserUnavailable(
        `브라우저(${this.endpoint})에 닿지 못했어요: ${(error as Error).message}`,
      );
    }
    const info = (await res.json().catch(() => ({}))) as { webSocketDebuggerUrl?: string };
    if (!res.ok || !info.webSocketDebuggerUrl)
      throw new BrowserUnavailable('브라우저의 답에 연결 주소가 없어요');
    return info.webSocketDebuggerUrl;
  }
}
