import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery } from '../../platform';
import { ToolCatalog } from '../external-tool/tool-catalog.policy';
import type { ApiConnectorRow, ExternalToolRow } from '../task.tables';
import { type ServiceHere, ServicesHereView } from './services-here.view';

// 팀이 붙여 둔 서비스 (docs/MCP.md 13장): Moida 앱의 연결 화면. 팀원의 앱도 본다 (이름과 상태만)
@Injectable()
export class ServicesHereQuery extends BaseQuery {
  async list(actor: Actor): Promise<ServicesHereView> {
    actor.assertCan(Actor.HUB);
    const spaceId = actor.requireSpace();
    const [tools, apis] = await Promise.all([
      this.sql<ExternalToolRow[]>`
        SELECT * FROM task.external_tools
        WHERE space_id = ${spaceId} AND status <> 'proposed' ORDER BY created_at, id`,
      this.sql<ApiConnectorRow[]>`
        SELECT * FROM task.api_connectors
        WHERE space_id = ${spaceId} AND status <> 'proposed' ORDER BY created_at, id`,
    ]);
    const services = [
      ...tools.map((r) => ServicesHereQuery.mcp(r)),
      ...apis.map((r) => ServicesHereQuery.api(r)),
    ];
    return new ServicesHereView(services, actor.ownerId === null);
  }

  private static mcp(r: ExternalToolRow): ServiceHere {
    const all = ToolCatalog.shown(r.catalog);
    const held = all.filter((t) => t.risk !== null).length;
    return {
      ...{ id: r.id, title: r.title, kind: 'mcp', tools: all.length - held, held },
      state: ServicesHereQuery.stateOf(r),
    };
  }

  private static stateOf(r: ExternalToolRow): ServiceHere['state'] {
    if (r.status === 'off') return 'off';
    if (r.catalog_pending !== null) return 'changed';
    if (r.auth === 'oauth' && r.token === null) return 'login';
    if (r.auth === 'header' && r.header_name !== null && r.secret === null) return 'key';
    if (r.checked_at === null || r.checked_at < r.updated_at) return 'waiting';
    return r.check_error === null ? 'ready' : 'failed';
  }

  private static api(r: ApiConnectorRow): ServiceHere {
    const operations = (r.spec as { operations?: unknown } | null)?.operations;
    const login = r.auth === 'oauth' && r.token === null;
    return {
      ...{ id: r.id, title: r.title, kind: 'api', held: 0 },
      state: r.status === 'off' ? 'off' : login ? 'login' : 'ready',
      tools: Array.isArray(operations) ? operations.length : 0,
    };
  }
}
