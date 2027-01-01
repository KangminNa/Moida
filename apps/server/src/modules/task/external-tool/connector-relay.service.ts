import type { IncomingMessage } from 'node:http';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseService,
  Database,
  Forbidden,
  SecretBox,
  Unauthenticated,
} from '../../platform';
import { TaskQuery } from '../task/task.query';
import { ConnectorRelayGateway } from './connector-relay.gateway';
import type { RelayInput } from './connector-relay.input';
import { ExternalToolQuery } from './external-tool.query';
import { ToolCatalog } from './tool-catalog.policy';
import { ToolSecrets } from './tool-secrets.policy';

// 원격 MCP를 서버가 이어 준다 (docs/MCP.md): 사람 컴퓨터의 앱에서 도는 일은 MCP의 토큰을 받지 않고 /mcp/x/<이름>으로 부른다.
// 부를 때마다 본다: 그 일이 아직 살아 있는가 · 그 에이전트에게 허락한 켜진 MCP인가 · 사람이 직접 할 도구가 아닌가 (ToolRisk, 원칙 7).
// 토큰은 여기서 붙이고 돌려주지 않는다. 바깥을 기다리는 동안 트랜잭션은 없다
@Injectable()
export class ConnectorRelayService extends BaseService {
  constructor(
    db: Database,
    private readonly tasks: TaskQuery,
    private readonly tools: ExternalToolQuery,
    private readonly gateway: ConnectorRelayGateway,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  async forward(actor: Actor, ask: RelayInput, gone: AbortSignal): Promise<IncomingMessage> {
    if (!(await this.tasks.isLive(actor))) throw new Unauthenticated('도는 일의 토큰이 필요해요');
    const agent = AgentActor.require(actor);
    // 도구를 좁힌 일(코드 칸 · 새것이 와서 시작한 차례)의 토큰에는 MCP를 주지 않았다 (ExternalToolQuery.forJob)
    if (agent.narrowed) throw new Forbidden('tool', '이 일에서는 MCP를 쓰지 못해요');
    const row = await this.tools.relayed(agent, ask.name);
    const closed = new Set(ToolCatalog.blocked(row.catalog));
    for (const tool of ask.calls) {
      if (closed.has(tool))
        throw new Forbidden(
          'tool',
          `${tool}은 지우기 · 보내기 · 결제 · 배포에 쓰는 도구라 AI가 쓰지 못해요. 사람이 직접 해 주세요`,
        );
      if (ToolCatalog.unseen(row.catalog, tool))
        throw new Forbidden(
          'tool',
          `${tool}은 확인한 도구 목록에 없어요. 관리자가 MCP 화면에서 연결 확인을 해야 해요`,
        );
    }
    const headers = { ...ask.headers, ...ToolSecrets.headers(row, this.box) };
    return this.gateway.send(row.url, { method: ask.method, headers, body: ask.body }, gone);
  }
}
