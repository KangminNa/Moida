import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** 바깥 MCP 도구 하나를 부른 결과: 글 조각을 이은 것, 그림(base64), 도구가 오류로 답했는가 */
export interface McpRemoteResult {
  readonly isError: boolean;
  readonly text: string;
  readonly images: readonly { data: string; mimeType: string }[];
}

// 바깥 MCP 서버를 부르는 쪽 (2026-12-06 작업장 W3f-1, docs/작업장.md 14.7). MCP SDK의 클라이언트를 가져오는 유일한 파일
// (서버 입구는 mcp-endpoint.ts). 부를 때마다 붙고 끝나면 닫는다 (세션을 오래 들지 않는다: 서버를 다시 띄워도 그대로).
// 무엇을 부르는지는 모른다. 주소에 비밀(키)이 있을 수 있어 오류 문구에 주소를 싣지 않는다
export class McpRemote {
  constructor(
    private readonly name: string,
    private readonly version: string,
  ) {}

  async call(
    url: string,
    tool: string,
    args: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<McpRemoteResult> {
    const client = new Client({ name: this.name, version: this.version });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { redirect: 'error' },
    });
    try {
      await client.connect(transport, { timeout: timeoutMs });
      const out = await client.callTool({ name: tool, arguments: args }, undefined, {
        timeout: timeoutMs,
      });
      const content = Array.isArray(out.content) ? out.content : [];
      const text: string[] = [];
      const images: { data: string; mimeType: string }[] = [];
      for (const part of content as {
        type?: unknown;
        text?: unknown;
        data?: unknown;
        mimeType?: unknown;
      }[]) {
        if (part.type === 'text' && typeof part.text === 'string') text.push(part.text);
        if (part.type === 'image' && typeof part.data === 'string')
          images.push({ data: part.data, mimeType: String(part.mimeType ?? 'image/png') });
      }
      return { isError: out.isError === true, text: text.join('\n'), images };
    } finally {
      await client.close().catch(() => undefined);
    }
  }
}
