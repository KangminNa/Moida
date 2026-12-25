import type { BrowserHost } from './browser-host';
import { BrowserPages, type BrowserTab } from './browser-page';
import { BrowserUnavailable } from './browser-tabs';

/** 남겨 둔 탭 하나: 어느 작업이 언제까지 남기는가 */
class KeptTab {
  constructor(
    readonly taskId: string,
    readonly until: number,
  ) {}
}

// 사이트 일이 연 탭의 수명 (2026-11-30, 운영에서 탭이 쌓여 Playwright MCP의 붙기가 30초를 넘겨 실패했다).
// Playwright MCP는 끝나도 탭을 닫지 않는다. 그래서 러너가 일이 끝날 때(성공 · 실패 · 시간 초과 · 취소 모두) 그 일이 연 탭을 닫는다.
//   "그 일이 연 탭" = 일을 시작할 때 없던, 로그인된 프로필(기본 컨텍스트)의 페이지. 탭 읽기의 빈 컨텍스트 탭은 건드리지 않는다.
//   승인을 기다리는 탭(붙잡은 클릭 · 누르기 계획 · 로그인)은 하나만 남기고 여기에 적어 둔다. 남긴 탭은
//     · 같은 작업이 다시 돌고 끝날 때 (승인 뒤 이어서 · 로그인 뒤 처음부터) 새로 남길 탭이 아니면 닫고
//     · 승인된 클릭을 눌러 결과 화면까지 끝나면 닫고 (ClickRunner, 결제 · 본인 인증 화면이나 바뀌어 누르지 않았으면 사람이 이어서 하도록 남긴다)
//     · 그 밖(거절 · 취소 · 러너가 모르는 끝)은 KEEP_MS가 지나면 다음 사이트 일이 끝날 때 닫는다
//     · 같이 하기의 탭(2026-11-30)은 HELP_MS가 지나면 그때 닫는다 (서버가 30분 뒤 일을 멈춘다. 이어서 하기면 그 전에 다시 쓴다)
// 적어 둔 목록은 러너 메모리에만 있다 (러너가 다시 뜨면 그 전에 남긴 탭은 사람이 콘솔에서 닫는다).
export class JobTabs {
  /** 남긴 탭을 기다리는 가장 긴 시간 (넘으면 닫는다. 그 뒤 승인된 클릭은 탭이 없어 누르지 않는다) */
  static readonly KEEP_MS = 24 * 60 * 60 * 1000;
  /** 같이 하기의 탭을 남기는 시간: 서버의 기한(30분)에 1분을 더한다 */
  static readonly HELP_MS = 31 * 60 * 1000;
  private readonly kept = new Map<string, KeptTab>();

  constructor(
    /** 러너의 믿는 브라우저 연결 (2026-11-30: 일마다 브라우저 단위 연결을 새로 열지 않는다) */
    readonly host: BrowserHost,
    private readonly now: () => number = Date.now,
  ) {}

  /** 멈춘 주소의 탭: 일이 새로 연 탭을 먼저, 없으면 같은 주소의 탭, 그래도 없고 새 탭이 하나뿐이면 그 탭 */
  static stopped(
    tabs: readonly BrowserTab[],
    url: string,
    before: ReadonlySet<string> | null,
  ): BrowserTab | null {
    const want = BrowserPages.withoutHash(url);
    const same = (t: BrowserTab) => BrowserPages.withoutHash(t.url) === want;
    const fresh = tabs.filter((t) => !before?.has(t.id));
    return fresh.find(same) ?? tabs.find(same) ?? (fresh.length === 1 ? (fresh[0] ?? null) : null);
  }

  /** 로그인된 프로필(기본 컨텍스트)의 페이지 id */
  pages(): Promise<Set<string>> {
    return this.host.pages();
  }

  /**
   * 일이 끝났다: 그 일이 연 탭(before에 없던 기본 컨텍스트 페이지)과 같은 작업이 앞서 남긴 탭, 오래 남은 탭을 닫는다.
   * keep(승인을 기다리는 탭)은 남기고 적어 둔다. 닫은 수를 돌려준다. 브라우저에 닿지 못하면 아무것도 닫지 않는다
   */
  async settle(
    taskId: string,
    before: ReadonlySet<string>,
    keep: string | null,
    /** 남길 시간 (같이 하기면 HELP_MS: 지나면 바로 닫는다) */
    ttl = JobTabs.KEEP_MS,
  ): Promise<number> {
    let open: Set<string>;
    try {
      open = await this.pages();
    } catch (error) {
      if (error instanceof BrowserUnavailable) return 0;
      throw error;
    }
    const now = this.now();
    const close = new Set([...open].filter((id) => !before.has(id) && !this.kept.has(id)));
    for (const [id, tab] of this.kept)
      if (tab.taskId === taskId || tab.until <= now) {
        this.kept.delete(id);
        if (open.has(id)) close.add(id);
      }
    if (keep !== null && open.has(keep)) {
      close.delete(keep);
      const kept = new KeptTab(taskId, now + ttl);
      this.kept.set(keep, kept);
      if (ttl < JobTabs.KEEP_MS) this.expire(keep, kept, ttl);
    }
    let closed = 0;
    for (const id of close) if (await this.close(id)) closed++;
    return closed;
  }

  /**
   * 승인된 클릭을 누르기 직전: 결제 · 본인 인증 회사의 화면으로 넘어갈 수 있게 그 탭의 나가는 길을 넓힌다.
   * 승인을 기다리는 동안은 허용 출처만 연다 (SiteRoute)
   */
  async pressing(tabId: string): Promise<void> {
    await this.host.widen(tabId);
  }

  /** 승인된 클릭이 끝났다: 결과 화면까지 끝났으면 닫고, 사람이 이어서 할 탭이면 목록에서만 뺀다 */
  async clicked(tabId: string, close: boolean): Promise<void> {
    this.kept.delete(tabId);
    if (close) await this.close(tabId);
  }

  /** 기한이 짧은 탭: 그때까지 같은 줄로 남아 있으면 닫는다 (러너가 끝나도 기다리지 않게 unref) */
  private expire(id: string, kept: KeptTab, ttl: number): void {
    const timer = setTimeout(() => {
      if (this.kept.get(id) !== kept) return;
      this.kept.delete(id);
      void this.close(id);
    }, ttl);
    timer.unref?.();
  }

  /** 남겨 둔 탭 (시험 · 상태 확인용) */
  keptTabs(): readonly string[] {
    return [...this.kept.keys()];
  }

  private async close(id: string): Promise<boolean> {
    try {
      return await this.host.closeTab(id);
    } catch {
      return false;
    }
  }
}
