import { BrowserDoorbell, type DeskWaiting } from './browser-doorbell';
import type { McpClient } from './mcp-client';

/** 탭 읽기의 MCP 도구 (browser-tabs 패키지). 패키지가 꺼져 있으면 도구가 없어 ToolRefused */
export class TabCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 읽어 달라는 브라우저 탭 주소들 (browser-tabs 패키지). 패키지가 꺼져 있으면 도구가 없어 ToolRefused */
  /** 읽어 달라는 주소들. blank면 에이전트의 읽기라 로그인 없는 새 빈 컨텍스트에서 내부 주소를 막고 읽는다 */
  /** 읽을 주소들과, 이 러너가 꺼낼 다른 일이 있는지 (waiting, 옛 서버면 null: BrowserDoorbell) */
  async pendingTabs(stop: AbortSignal): Promise<{
    reads: readonly {
      id: string;
      url: string;
      blank: boolean;
      shot: boolean;
      /** 로그인해 읽는 곳의 호스트 (찾기의 로그인, browser-tabs 0.29). 그 호스트의 쿠키만 새 창에 싣는다 */
      login: string | null;
    }[];
    waiting: DeskWaiting;
    /** 사이트 동시 수 (browser-tabs 0.23, 옛 서버면 null) */
    browser: { siteLimit: number | null };
  }> {
    const body = await this.mcp.call('browser_tab_pending', {}, 0, stop);
    const reads = body.list('reads').map((r) => ({
      id: r.text('id'),
      url: r.text('url'),
      blank: r.flag('blank'),
      shot: r.flag('shot'),
      login: r.optionalText('login'),
    }));
    return {
      reads,
      waiting: BrowserDoorbell.waitingOf(body.child('waiting')),
      browser: { siteLimit: body.optionalNumber('site_limit') },
    };
  }

  /** 읽은 탭을 남긴다. 읽지 못했으면 error만 */
  async saveTab(
    id: string,
    read: { title: string; body: string; shot?: string } | { error: string },
  ): Promise<void> {
    await this.mcp.call('browser_tab_save', { id, ...read });
  }
}
