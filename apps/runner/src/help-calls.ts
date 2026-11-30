import { McpClient } from './mcp-client';

/** browser_help_needed의 답: 같이 하기 결재의 대상(사이트 · 판)과 줄 id */
export type HelpTarget = { siteId: string; siteVersion: number; siteName: string; helpId: string };

/**
 * 같이 하기의 러너 쪽 MCP 도구 (browser-tabs 0.22, 2026-11-30): 사이트 일이 help()로 멈춘 탭의 화면 · 까닭 · 물음을 남기고
 * 결재(browser.site.help)의 대상을 받는다. 모양의 원본은 plugins/browser-tabs/moida-plugin.json의 tools다
 */
export class HelpCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 러너의 기기 토큰으로 (서버의 도구는 그 작업의 임대를 쥔 러너만 받는다) */
  static of(config: { mcpUrl: string; deviceToken: string | null }): HelpCalls {
    return new HelpCalls(new McpClient(config.mcpUrl, config.deviceToken ?? ''));
  }

  async needed(
    taskId: string,
    page: {
      url: string;
      title: string;
      image: string | null;
      tabId: string;
      reason: string;
      ask: string | null;
    },
  ): Promise<HelpTarget> {
    const body = await this.mcp.call('browser_help_needed', {
      task_id: taskId,
      page_url: page.url,
      ...(page.title ? { page_title: page.title.slice(0, 300) } : {}),
      ...(page.image ? { image: page.image } : {}),
      ...(page.tabId ? { tab_id: page.tabId } : {}),
      reason: page.reason,
      ...(page.ask ? { ask: page.ask } : {}),
    });
    return {
      siteId: body.text('site_id'),
      siteVersion: body.number('site_version'),
      siteName: body.text('site_name'),
      helpId: body.text('help_id'),
    };
  }
}
