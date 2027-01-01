import type { McpClient } from './mcp-client';

/** 꺼내는 도구와 답하는 도구 */
const TOOLS = {
  command: ['hub_command_take', 'hub_command_tidy_answer'],
  note: ['hub_note_take', 'hub_note_answer'],
  rule: ['session_rule_take', 'session_rule_answer'],
  end: ['session_note_take', 'session_note_answer'],
  left: ['session_left_take', 'session_left_answer'],
} as const;

/** 정리할 큐: 명령 책(T8b) · 앱별 사용법(V3b) · 되풀이된 지적(docs/세션.md 12장) · 지난 세션의 결론(13장) · 끝난 일 끄기(13c장) */
export type TidyQueue = keyof typeof TOOLS;

/** hub · session 모듈의 정리 큐 도구. 서버 러너만 부를 수 있다 */
export class HubTidyCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 큐에서 하나. 없으면 null (서버는 기다리지 않는다) */
  async take(queue: TidyQueue, stop: AbortSignal): Promise<{ id: string; ask: string } | null> {
    const body = await this.mcp.call(TOOLS[queue][0], {}, 30_000, stop);
    if (body.field('item') === null || body.field('item') === undefined) return null;
    const item = body.child('item');
    return { id: item.text('id'), ask: item.text('ask') };
  }

  async answer(
    queue: TidyQueue,
    id: string,
    body: { text: string } | { error: string },
  ): Promise<void> {
    await this.mcp.call(TOOLS[queue][1], { id, ...body });
  }
}
