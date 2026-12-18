import type { PushCaller, PushReply } from '@moida/transcript';

// 허브 기기의 토큰으로 서버의 MCP 도구 하나를 부른다 (T6: session_push).
// 허브 기기는 권한 hub · sessions를 갖는다 (서버 account/device/device-scope.policy.ts). JSON-RPC over HTTP, 답이 SSE면 마지막 data 줄
export class HubMcp implements PushCaller {
  private static readonly TIMEOUT_MS = 60_000;

  constructor(
    private readonly server: () => string | null,
    private readonly token: () => Promise<string>,
  ) {}

  async call(tool: string, args: object): Promise<PushReply> {
    const site = this.server();
    if (!site) throw new Error('서버에 붙기 전이에요');
    const res = await fetch(`${site.replace(/\/+$/, '')}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${await this.token()}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: tool, arguments: args },
      }),
      signal: AbortSignal.timeout(HubMcp.TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`서버가 ${res.status}로 답했어요`);
    return HubMcp.reply(await res.text());
  }

  static reply(text: string): PushReply {
    const json = text.trimStart().startsWith('{')
      ? text
      : (text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .pop()
          ?.slice(5) ?? '{}');
    const body = JSON.parse(json) as {
      result?: {
        isError?: boolean;
        structuredContent?: Record<string, unknown>;
        content?: { text?: string }[];
      };
      error?: { message?: string };
    };
    if (body.error) throw new Error(body.error.message ?? '서버가 거절했어요');
    const result = body.result ?? {};
    if (result.isError) {
      let refused: { code: string; message: string } = { code: 'error', message: '' };
      try {
        refused = JSON.parse(result.content?.[0]?.text ?? '{}');
      } catch {}
      return { refused };
    }
    return { value: result.structuredContent ?? {} };
  }
}
