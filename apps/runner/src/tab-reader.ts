import { Backoff, pause } from './backoff';
import type { BrowserDoorbell } from './browser-doorbell';
import type { BrowserSlot } from './browser-slot';
import { type BrowserTabs, BrowserUnavailable, TabUnreadable } from './browser-tabs';
import { ExploreProxy } from './explore-proxy';
import { AccessDenied, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { RunLog } from './redactor';

// browser-tabs 패키지의 러너 쪽. 브라우저(MOIDA_BROWSER_URL)가 있는 러너만 돈다.
// 읽어 달라는 주소를 받아(browser_tab_pending) 브라우저 탭으로 열어 읽고 남긴다(browser_tab_save).
// 작업 대기열(next_jobs)과 따로 돈다: 탭 읽기는 AI를 부르지 않아 일과 한도를 나눠 쓰지 않는다.
// 로그에는 요청 id와 주소의 호스트만 남긴다 (경로 · 내용은 남기지 않는다).
// 에이전트의 읽기(blank, 2026-11-24 browser_read)는 로그인 없는 새 빈 컨텍스트에서 내부 주소를 막는 프록시로만 나간다.
// 에이전트가 결과를 기다리므로 자주 묻고, 한 번에 READ_AT_ONCE개씩 함께 읽는다.
// 이 고리가 러너의 브라우저 일을 대표로 묻는다 (2026-11-28 정리 B14): 답의 waiting으로 결재된 클릭 · 로그인 카드 · 사이트 도구의
// 고리를 깨운다(BrowserDoorbell). 그 고리들은 따로 자주 묻지 않는다
export class TabReader {
  /** 읽을 것이 없을 때 다시 묻는 간격 (에이전트가 browser_read_result로 기다린다, 다른 브라우저 일도 이 간격으로 알게 된다) */
  static readonly IDLE_MS = 2_000;
  /** 함께 여는 탭 수 */
  static readonly READ_AT_ONCE = 3;
  /** 에이전트의 읽기로 남기는 글자 수 */
  static readonly AGENT_BODY_MAX = 40_000;
  /** 패키지가 꺼져 있을 때 (도구가 없을 때) 다시 묻는 간격 */
  static readonly OFF_MS = 300_000;
  private readonly backoff = new Backoff(5_000, 300_000);
  private off = false;
  /** 에이전트의 읽기가 나가는 프록시 (처음 쓸 때 띄우고 run이 끝나면 닫는다) */
  private proxy: Promise<ExploreProxy> | null = null;

  constructor(
    private readonly server: MoidaServer,
    private readonly browser: BrowserTabs,
    private readonly log: RunLog,
    private readonly doorbell: BrowserDoorbell | null = null,
    /** 서버가 알린 브라우저 정책(사이트 동시 수 · 사람이 쓰는 중)을 받는 자리 (2026-11-30) */
    private readonly slot: BrowserSlot | null = null,
  ) {}

  /** stop까지 돈다. 토큰이 거절되면 AccessDenied를 그대로 던진다 (러너가 다시 연결한다) */
  async run(stop: AbortSignal): Promise<void> {
    this.log.info('브라우저 탭 읽기를 켰어요');
    try {
      await this.loop(stop);
    } finally {
      const proxy = this.proxy;
      this.proxy = null;
      await proxy?.then((p) => p.close()).catch(() => undefined);
    }
  }

  private async loop(stop: AbortSignal): Promise<void> {
    while (!stop.aborted) {
      try {
        const { reads: asked, waiting, browser } = await this.server.tabs.pendingTabs(stop);
        this.doorbell?.ring(waiting);
        this.slot?.apply(browser);
        if (this.off) this.log.info('브라우저 탭 패키지가 켜져 있어요. 읽기를 시작해요');
        this.off = false;
        this.backoff.reset();
        for (let i = 0; i < asked.length; i += TabReader.READ_AT_ONCE) {
          // 함께 연 탭이 모두 끝난 뒤에 실패를 던진다 (도는 탭을 두고 다시 물으면 같은 주소를 두 번 연다)
          const settled = await Promise.allSettled(
            asked
              .slice(i, i + TabReader.READ_AT_ONCE)
              .map(async (tab) =>
                this.readOne(tab, tab.blank ? await this.proxyUrl() : null, stop),
              ),
          );
          const failed = settled.find((r) => r.status === 'rejected');
          if (failed) throw failed.reason;
        }
        if (asked.length === 0) await pause(TabReader.IDLE_MS, stop);
      } catch (error) {
        if (stop.aborted) break;
        if (error instanceof AccessDenied) throw error;
        if (error instanceof ToolRefused && /도구가 없어요/.test(error.message)) {
          if (!this.off)
            this.log.info('브라우저 탭 패키지가 꺼져 있어요. 플러그인에서 켜면 읽어요');
          this.off = true;
          await pause(TabReader.OFF_MS, stop);
          continue;
        }
        // 브라우저가 없는 동안은 읽어 달라는 주소를 실패로 남기지 않는다: 요청은 그대로 두고 다시 묻는다
        const why = error instanceof BrowserUnavailable ? '브라우저를 기다려요' : '다시 시도해요';
        this.log.info(`브라우저 탭: ${why}: ${(error as Error).message}`);
        await this.backoff.wait(stop);
      }
    }
  }

  /** 함께 읽는 탭들이 한 프록시를 나눠 쓴다 (띄우는 중인 것을 함께 기다린다) */
  private async proxyUrl(): Promise<string> {
    this.proxy ??= ExploreProxy.start();
    return (await this.proxy).url;
  }

  /**
   * 하나를 읽어 남긴다. 페이지를 읽지 못했으면 그 이유를 남긴다 (같은 주소를 계속 다시 열지 않게).
   * 브라우저에 닿지 못하면(BrowserUnavailable) 남기지 않고 그대로 던져 run이 기다렸다 다시 한다
   */
  private async readOne(
    tab: { id: string; url: string; blank: boolean; shot: boolean; login: string | null },
    proxy: string | null,
    stop: AbortSignal,
  ): Promise<void> {
    const { id, url } = tab;
    const host = TabReader.hostOf(url);
    try {
      // 로그인 읽기도 새 창 · 프록시 그대로, 그 호스트의 쿠키만 싣는다 (빈 창이 아니면 로그인된 프로필이라 따로 싣지 않는다)
      const login = tab.blank ? tab.login : null;
      const text = await this.browser.read(url, stop, proxy, tab.shot, login);
      // 에이전트의 읽기는 글을 줄인다: 에이전트는 30,000자까지만 받고, 그림과 함께 MCP 본문(512KB) 안에 들어야 한다
      const body = tab.blank ? text.body.slice(0, TabReader.AGENT_BODY_MAX) : text.body;
      await this.server.tabs.saveTab(id, {
        title: text.title,
        body,
        ...(text.shot ? { shot: text.shot.toString('base64') } : {}),
      });
      this.log.info(`브라우저 탭을 읽었어요: ${host} (${text.body.length}자)`);
    } catch (error) {
      if (stop.aborted || !(error instanceof TabUnreadable)) throw error;
      await this.server.tabs.saveTab(id, { error: error.message });
      this.log.info(`브라우저 탭을 읽지 못했어요: ${host} — ${error.message}`);
    }
  }

  private static hostOf(url: string): string {
    return URL.canParse(url) ? new URL(url).host : '(주소 아님)';
  }
}
