import { BaseGateway, ExternalFailure, McpRemote, type McpRemoteResult } from '../../platform';

// Penpot MCP (docs/작업장.md 14.7, W3f-1): https://design.<사이트>/mcp/stream?userToken=<Moda의 MCP 키>.
// Penpot의 공식 MCP 서버(penpot-mcp, 다중 사용자 모드)는 키의 사람이 연 브라우저 탭의 플러그인으로 일을 보낸다:
// 서버 브라우저의 Moda 탭이 그 파일을 열고 있어야 그린다 (ModaBrowserGateway.openDesign). 에이전트는 이것을 직접 보지 않고
// Moida의 room_design_* 도구로만 부른다. 키는 주소에만 있고 오류 문구에는 싣지 않는다
export class PenpotMcpGateway extends BaseGateway {
  /** 그리는 코드는 오래 걸릴 수 있다 */
  private static readonly CALL_MS = 120_000;
  protected readonly name = 'Penpot MCP';
  protected override readonly timeoutMs = PenpotMcpGateway.CALL_MS + 5_000;
  private readonly remote = new McpRemote('moida', '1');

  constructor(
    /** Penpot의 바깥 주소 (출처). 없으면 null */
    private readonly origin: string | null,
  ) {
    super();
  }

  static fromEnv(env: Readonly<Record<string, string | undefined>>): PenpotMcpGateway {
    const raw = env.MOIDA_PENPOT_URL?.trim();
    return new PenpotMcpGateway(raw ? new URL(raw).origin : null);
  }

  /** 도구 하나 (execute_code · high_level_overview · penpot_api_info · export_shape) */
  tool(mcpKey: string, tool: string, args: Record<string, unknown>): Promise<McpRemoteResult> {
    if (!this.origin) throw new ExternalFailure('Penpot 주소(MOIDA_PENPOT_URL)가 없어요');
    const key = encodeURIComponent(mcpKey);
    const url = `${this.origin}/mcp/stream?userToken=${key}`;
    return this.call(async () => {
      try {
        return await this.remote.call(url, tool, args, PenpotMcpGateway.CALL_MS);
      } catch (e) {
        // 라이브러리의 오류 문구에 주소(키)가 담길 수 있다
        const text = e instanceof Error ? e.message : String(e);
        throw new Error(text.split(key).join('…').split(mcpKey).join('…').slice(0, 300));
      }
    });
  }
}
