import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Actor } from './actor';
import type { BaseTool } from './base-tool';
import { Database } from './database';
import { DomainError, Forbidden } from './errors';

/** 입구가 요청 로그에 남길 것 (리팩토링 6단계): 부른 것(도구 이름 · tools/list), 알 수 없는 오류, 되풀이 묻기의 성공(남기지 않음) */
export interface McpTrace {
  called(what: string): void;
  quiet(): void;
  failed(error: unknown): void;
}

// MCP 입구. MCP SDK의 서버를 가져오는 유일한 파일이다 (외부 라이브러리는 platform/base 안에서만, 객체설계 10장).
// 요청마다 서버를 새로 만드는 상태 없는 방식이라, 서버를 여러 개 띄워도 그대로 동작한다.
// 도구는 BaseTool만 알면 되고, 오류는 DomainError.toJSON()으로 AI가 고칠 수 있게 돌려준다.
export class McpEndpoint {
  constructor(
    private readonly name: string,
    private readonly version: string,
    /** 지금 열린 도구들. 요청마다 묻는다: 기능 패키지를 켜고 끄면 재시작 없이 도구가 바뀐다 */
    private readonly toolsNow: () => readonly BaseTool[],
    /** AI 도구가 서버에 붙을 때 받는 안내 (스킬이 없는 도구도 이것만 보고 쓸 수 있게) */
    private readonly instructions: string,
    /**
     * 도구마다 설명과 칸 설명을 얹은 입력 모양 (글은 코드 밖에서: 설명서 · 기능 패키지의 목록 파일 · 요청자 공간의 콘솔 판).
     * 받은 도구와 같은 순서로 돌려준다
     */
    private readonly describe: (
      actor: Actor,
      tools: readonly BaseTool[],
    ) => Promise<readonly { description: string; inputSchema: Record<string, unknown> }[]>,
    /**
     * 도구를 부르기 전의 문 (에이전트 훅 before_tool, docs/운영.md D28): 막으려면 DomainError를 던진다.
     * 무엇을 막는지는 등록한 쪽이 정한다 (platform은 모른다)
     */
    private readonly gate?: (
      actor: Actor,
      tool: string,
      args: Readonly<Record<string, unknown>>,
    ) => Promise<void>,
  ) {}

  /** 이 요청자에게 있는 도구인가: 작업 종류가 좁힌 목록, 팀원이면 팀원에게 연 도구만 */
  private static open(actor: Actor, tool: BaseTool): boolean {
    return actor.mayUseTool(tool.name) && (actor.ownerId === null || tool.team);
  }

  /** 인증된 요청자(기기) 하나의 HTTP 요청 하나 (POST·GET·DELETE /mcp). site: 서버의 사이트 주소 */
  async handle(
    actor: Actor,
    site: string,
    req: IncomingMessage,
    res: ServerResponse,
    body: unknown,
    trace?: McpTrace,
  ): Promise<void> {
    const server = new Server(
      { name: this.name, version: this.version },
      { capabilities: { tools: {} }, instructions: this.instructions },
    );
    const tools = this.toolsNow();
    const visible = tools.filter((t) => McpEndpoint.open(actor, t) && t.allows(actor));
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      trace?.called('tools/list');
      const described = await this.describe(actor, visible);
      return {
        tools: visible.map((t, i) => {
          const said = described[i] ?? { description: '', inputSchema: {} };
          return {
            name: t.name,
            description: said.description,
            inputSchema: { type: 'object' as const, ...said.inputSchema },
            annotations: {
              readOnlyHint: t.readOnly,
              destructiveHint: t.destructive,
              idempotentHint: t.idempotent,
              openWorldHint: false,
            },
          };
        }),
      };
    });
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const tool = tools.find((t) => t.name === request.params.name);
      trace?.called(request.params.name);
      try {
        if (!tool || !McpEndpoint.open(actor, tool))
          throw new Forbidden('tool', `${request.params.name} 도구가 없어요`);
        if (!tool.allows(actor)) throw new Forbidden(tool.scope);
        const args = request.params.arguments ?? {};
        if (this.gate) await this.gate(actor, tool.name, args);
        const answer = await tool.handle(actor, args, site);
        const result = answer.toJSON();
        if (tool.polled) trace?.quiet();
        // 그림은 글 뒤에 image로 (structuredContent에는 싣지 않는다: 글 크기가 커지지 않게)
        const images = (answer.images?.() ?? []).map((i) => ({
          type: 'image' as const,
          data: i.data,
          mimeType: i.mimeType,
        }));
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(result) }, ...images],
          structuredContent: result as Record<string, unknown>,
        };
      } catch (error) {
        // DB 시간 제한에 걸린 오류는 busy로 알린다 (러너는 busy를 받으면 같은 요청을 다시 보낸다)
        const known = error instanceof DomainError ? error : Database.busy(error);
        if (!known) {
          trace?.failed(error);
          throw error;
        }
        return {
          isError: true,
          content: [{ type: 'text' as const, text: JSON.stringify(known.toJSON()) }],
        };
      }
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }
}
