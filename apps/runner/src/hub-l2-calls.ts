import type { McpClient } from './mcp-client';

/** 서버의 빠른 모델 도구 (T2 2026-12-18, hub 모듈). 서버 러너만 부를 수 있다 */
export class HubL2Calls {
  constructor(private readonly mcp: McpClient) {}

  /** 허브들이 물은 것. 없으면 waitSeconds까지 기다린다 */
  async take(waitSeconds: number, stop: AbortSignal): Promise<{ id: string; ask: string }[]> {
    const body = await this.mcp.call(
      'hub_l2_take',
      { wait_seconds: waitSeconds },
      waitSeconds * 1000,
      stop,
    );
    return body.list('asks').map((a) => ({ id: a.text('id'), ask: a.text('ask') }));
  }

  async answer(id: string, body: { text: string } | { error: string }): Promise<void> {
    await this.mcp.call('hub_l2_answer', { id, ...body });
  }
}
