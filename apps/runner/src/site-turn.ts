import { pause } from './backoff';
import type { BrowserPages, BrowserTab } from './browser-page';
import { BrowserSlot } from './browser-slot';
import { McpClient } from './mcp-client';
import { RunEvent } from './progress';

/**
 * browser_job_live (browser-tabs 0.23, 2026-11-30): 도는 사이트 일의 지금 탭 · 사람이 쓰는 중이라 기다리는 사이트 · 끝남을 알린다.
 * 대화 옆 칸이 그 일의 탭만 보여 주고 기다림을 띄운다. 모양의 원본은 plugins/browser-tabs/moida-plugin.json의 tools다
 */
export class LiveCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 러너의 기기 토큰으로 (서버의 도구는 그 작업의 임대를 쥔 러너만 받는다) */
  static of(config: { mcpUrl: string; deviceToken: string | null }): LiveCalls {
    return new LiveCalls(new McpClient(config.mcpUrl, config.deviceToken ?? ''));
  }

  async report(
    taskId: string,
    now: { tab?: BrowserTab | null; waiting?: string | null; done?: boolean },
  ): Promise<void> {
    const url = now.tab?.url;
    await this.mcp.call('browser_job_live', {
      task_id: taskId,
      ...(now.tab ? { tab_id: now.tab.id } : {}),
      ...(url && /^https?:\/\//i.test(url) ? { page_url: url.slice(0, 2000) } : {}),
      ...(now.waiting ? { waiting: now.waiting } : {}),
      ...(now.done ? { done: true } : {}),
    });
  }
}

// 사이트 일 하나의 브라우저 차례 (2026-11-30, 사이트 단위 잠금 · 사람 우선).
//   take: 사람이 그 사이트를 쓰는 중(콘솔 화면을 최근에 조작)이면 그동안 기다리며 서버에 알린다 (대화 옆 칸의 "기다리는 중").
//         관리자가 "지금 하게 하기"를 누르면 서버의 human_busy에서 빠져 다음 확인에 이어 간다. 그 뒤 사이트 자리를 잡는다.
//   follow: 이 일의 탭(관문이 허락한 탭 중 마지막)과 주소를 몇 초마다 알린다. 대화 옆 칸이 그 탭만 따라간다
// 알리기가 실패해도 일은 그대로 간다 (화면 보기는 덤이다)
export class SiteTurn {
  /** 사람이 쓰는 중인지 다시 보는 간격 */
  static readonly WAIT_MS = 5_000;
  /** 이 일의 탭을 알리는 간격 */
  static readonly FOLLOW_MS = 3_000;

  private unfollow: (() => Promise<void>) | null = null;

  constructor(
    private readonly slot: BrowserSlot,
    private readonly calls: LiveCalls | null,
    private readonly taskId: string,
  ) {}

  /** 그 사이트의 자리를 잡는다 (사람이 쓰는 중이면 기다린 뒤). 기다리기 시작하면 진행 기록에 한 줄 */
  async take(
    url: string,
    signal: AbortSignal,
    note: (event: RunEvent) => void = () => {},
  ): Promise<(() => void) | null> {
    const key = BrowserSlot.keyOf(url);
    let waited = false;
    while (this.slot.humanUses(key) && !signal.aborted) {
      if (!waited) note(new RunEvent(RunEvent.READ, `${key}: 브라우저를 쓰는 중이라 기다려요`, 0));
      waited = true;
      await this.tell({ waiting: key });
      await pause(SiteTurn.WAIT_MS, signal);
    }
    if (signal.aborted) return null;
    if (waited) await this.tell({});
    const free = await this.slot.take(signal, key);
    if (free === null) return null;
    // 자리를 놓을 때 탭 알리기도 멈추고 끝남을 알린다 (기다리지 않는다)
    return () => {
      free();
      void this.unfollow?.();
      this.unfollow = null;
    };
  }

  /** 이 일의 탭: 관문이 허락한 탭 중 마지막(가장 나중에 연 것), 관문이 없으면 일이 시작한 뒤 생긴 탭 중 마지막 */
  static mine(
    tabs: readonly BrowserTab[],
    targets: ReadonlySet<string> | null,
    before: ReadonlySet<string>,
  ): BrowserTab | null {
    if (targets) {
      const ids = [...targets];
      for (let i = ids.length - 1; i >= 0; i--) {
        const tab = tabs.find((t) => t.id === ids[i]);
        if (tab) return tab;
      }
      return null;
    }
    return tabs.filter((t) => !before.has(t.id)).at(-1) ?? null;
  }

  /** 이 일의 탭을 따라 알린다. take가 준 함수로 자리를 놓을 때 멈추고 끝남을 알린다 */
  follow(
    pages: BrowserPages,
    targets: ReadonlySet<string> | null,
    before: ReadonlySet<string>,
  ): void {
    const stop = new AbortController();
    const loop = async () => {
      while (!stop.signal.aborted) {
        const tabs = await pages.tabs(stop.signal).catch(() => null);
        const tab = tabs ? SiteTurn.mine(tabs, targets, before) : null;
        // 바뀌지 않아도 알린다: 서버는 2분 소식이 없으면 그 일을 목록에서 뺀다
        if (tab) await this.tell({ tab });
        await pause(SiteTurn.FOLLOW_MS, stop.signal);
      }
    };
    const running = loop();
    this.unfollow = async () => {
      stop.abort();
      await running;
      await this.tell({ done: true });
    };
  }

  private async tell(now: Parameters<LiveCalls['report']>[1]): Promise<void> {
    await this.calls?.report(this.taskId, now).catch(() => undefined);
  }
}
