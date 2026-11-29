import type { McpClient } from './mcp-client';

/**
 * 막힌 출처 요청의 러너 쪽 MCP 도구 (browser-tabs 0.18, 2026-11-29): 사이트 일에서 실제로 막힌 출처를 사이트에 "더할 출처"로 적고
 * 결재(browser.site.origins)의 대상을 받는다. 모양의 원본은 plugins/browser-tabs/moida-plugin.json의 tools다
 */
export class OriginCalls {
  constructor(private readonly mcp: McpClient) {}

  async needed(
    taskId: string,
    pageUrl: string,
    origins: readonly string[],
  ): Promise<{ siteId: string; siteVersion: number; siteName: string; origins: string[] }> {
    const body = await this.mcp.call('browser_origins_needed', {
      task_id: taskId,
      page_url: pageUrl,
      origins,
    });
    return {
      siteId: body.text('site_id'),
      siteVersion: body.number('site_version'),
      siteName: body.text('site_name'),
      origins: [...body.texts('origins')],
    };
  }
}
