import type { PushCaller, PushReply } from '@moida/transcript';
import type { ByteSender } from '../ask/photo-box';
import type { HubRest, RestAnswer } from '../ship/app-pulls';

// 허브 기기의 토큰으로 서버의 MCP 도구 하나를 부른다 (T6: session_push).
// 허브 기기는 권한 hub · sessions를 갖는다 (서버 account/device/device-scope.policy.ts). JSON-RPC over HTTP, 답이 SSE면 마지막 data 줄
export class HubMcp implements PushCaller, HubRest, ByteSender {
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

  /** 앱에 연 REST 경로 하나 (PR 열기, docs/허브.md 5d-4장). 거절도 상태와 함께 돌려준다 */
  rest(method: string, path: string, body?: object): Promise<RestAnswer> {
    return this.http(method, path, body && ['application/json', JSON.stringify(body)]);
  }

  /** 파일 하나 올리기 (대화에 붙일 사진, 5d-9장) */
  send(path: string, bytes: Buffer): Promise<RestAnswer> {
    return this.http('POST', path, ['application/octet-stream', new Uint8Array(bytes)]);
  }

  private async http(
    method: string,
    path: string,
    body?: readonly [type: string, body: string | Uint8Array<ArrayBuffer>],
  ): Promise<RestAnswer> {
    const site = this.server();
    if (!site) throw new Error('서버에 붙기 전이에요');
    const res = await fetch(`${site.replace(/\/+$/, '')}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await this.token()}`,
        ...(body ? { 'content-type': body[0] } : {}),
      },
      body: body?.[1],
      signal: AbortSignal.timeout(HubMcp.TIMEOUT_MS),
    });
    const got = await res.json().catch(() => null);
    return { status: res.status, body: typeof got === 'object' && got !== null ? got : {} };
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
