import type { McpClient } from './mcp-client';

/** 명령 책의 큐 도구 (T8b 2026-12-18, hub 모듈). 서버 러너만 부를 수 있다 */
export class HubCommandCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 큐에서 하나. 없으면 null (서버는 기다리지 않는다) */
  async take(stop: AbortSignal): Promise<{ id: string; ask: string } | null> {
    const body = await this.mcp.call('hub_command_take', {}, 30_000, stop);
    if (body.field('item') === null || body.field('item') === undefined) return null;
    const item = body.child('item');
    return { id: item.text('id'), ask: item.text('ask') };
  }

  async answer(id: string, body: { text: string } | { error: string }): Promise<void> {
    await this.mcp.call('hub_command_tidy_answer', { id, ...body });
  }
}
