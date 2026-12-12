import { Injectable } from '@nestjs/common';
import { AgentLogins, BaseGateway, ExternalFailure, type McpRemoteResult } from '../../platform';
import { ModaBrowserGateway } from '../penpot/moda-browser.gateway';
import { PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotMcpGateway } from '../penpot/penpot-mcp.gateway';

// 서버 브라우저의 Moda 탭에서 Penpot MCP 도구 하나 (W3f-1에서 DesignService 안에 있던 것, G3 2026-12-06에 나눴다:
// AI의 디자인 도구(DesignService)와 보드를 그림 버전으로 남기기(DesignKeepService)가 함께 쓴다).
// Penpot MCP는 Moda 탭이 그 파일을 열고 있어야 그려서, 탭 하나를 줄 세워 쓴다 (ModaBrowserGateway.exclusive). 트랜잭션 밖에서 부른다
@Injectable()
export class DesignTabGateway extends BaseGateway {
  protected readonly name = 'Penpot 디자인 탭';
  /** 파일을 새로 열고 플러그인이 붙기를 기다리는 시간 */
  private static readonly READY_MS = 30_000;
  /** 플러그인이 붙어 있는지: 붙었으면 탭이 연 파일의 id, 아니면 Penpot MCP가 "No Penpot instance connected" */
  private static readonly PROBE = 'return penpot.currentFile ? penpot.currentFile.id : null;';

  constructor(
    private readonly penpot: PenpotGateway,
    private readonly mcp: PenpotMcpGateway,
    private readonly browser: ModaBrowserGateway,
    private readonly logins: AgentLogins,
  ) {
    super();
  }

  /** 그 파일을 Moda 탭에 열고(이미 열려 있으면 그대로) 도구 하나 */
  run(
    spaceId: string,
    teamId: string,
    fileId: string,
    mcpKey: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<McpRemoteResult> {
    const origin = this.penpot.workspaceUrl(teamId, fileId);
    const once = async () => {
      const opened = await this.browser.openDesign(new URL(origin).origin, origin, (url) => {
        const ticketed = new URL(url);
        ticketed.searchParams.set('agent_ticket', this.logins.issue(spaceId, new Date()));
        return ticketed.toString();
      });
      if (opened) await this.ready(mcpKey, fileId);
      return this.mcp.tool(mcpKey, tool, args);
    };
    return this.browser.exclusive(async () => {
      const out = await once();
      if (!DesignTabGateway.detached(out)) return out;
      // 열어 둔 탭의 플러그인이 떨어졌다 (탭이 오래돼 연결이 끊김, Moda를 다시 연결해 MCP 키가 바뀜):
      // 탭을 새로 읽어 플러그인을 다시 붙이고 한 번만 더 부른다 (2026-12-10)
      this.browser.reloadDesign();
      return once();
    });
  }

  /** Penpot MCP가 "이 키로 붙은 Penpot 탭이 없다"고 답했는가 */
  private static detached(out: McpRemoteResult): boolean {
    return out.isError && /no penpot instance connected/i.test(out.text);
  }

  /**
   * 파일을 새로 열면 플러그인이 붙고 그 파일을 열고 있을 때까지 물어본다. 개요(high_level_overview)는 서버가 글만 돌려주는
   * 도구라 플러그인 없이도 되므로 쓰지 않는다: 플러그인을 거치는 execute_code로 지금 파일의 id를 받는다 (2026-12-12)
   */
  private async ready(mcpKey: string, fileId: string): Promise<void> {
    const until = Date.now() + DesignTabGateway.READY_MS;
    while (Date.now() < until) {
      const out = await this.mcp
        .tool(mcpKey, 'execute_code', { code: DesignTabGateway.PROBE })
        .catch(() => null);
      if (out && !out.isError && out.text.includes(fileId)) return;
      await new Promise((done) => setTimeout(done, 2_000));
    }
    throw new ExternalFailure(
      'Penpot MCP 플러그인이 붙지 않았어요 (서버 브라우저의 Moda 탭)',
    ).because('design_tab');
  }
}
