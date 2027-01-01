import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, DomainError, Forbidden } from '../../platform';
import { ConnectorPresets } from '../external-tool/connector-preset.policy';
import type { ExternalToolRow } from '../task.tables';
import { RegistryCopyQuery } from '../tool-finder/registry-copy.query';
import { RegistryServer } from '../tool-finder/registry-server.policy';
import { ToolRegistryGateway } from '../tool-finder/tool-registry.gateway';
import type { FindConnectInput } from './connect.input';
import { ConnectFoundView, type ConnectWay } from './connect.view';
import { McpAskGateway } from './mcp-ask.gateway';
import type { ServiceAsk } from './service-ask.policy';
import { ServiceMatch } from './service-match.policy';

type Added = Pick<ExternalToolRow, 'name' | 'url'>;

// 연결 찾기 (docs/MCP.md 13장): 이름이나 주소 하나로 붙이는 길을 찾는다. 관리자만.
// 추천 목록 → 매일 받는 사본의 공식 → 그 도메인의 mcp.에 직접 묻기 차례로, 앞에서 찾으면 뒤는 하지 않는다.
// 바깥을 부르는 동안 트랜잭션을 열지 않는다
@Injectable()
export class ConnectQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly copies: RegistryCopyQuery,
    private readonly registry: ToolRegistryGateway,
    private readonly mcp: McpAskGateway,
  ) {
    super(db);
  }

  async find(actor: Actor, req: FindConnectInput): Promise<ConnectFoundView> {
    actor.assertOwner();
    return this.look(actor, req);
  }

  /** Moida 앱의 연결 화면. 관리자의 앱만 */
  async findHere(actor: Actor, req: FindConnectInput): Promise<ConnectFoundView> {
    actor.assertCan(Actor.HUB);
    if (actor.ownerId !== null) throw new Forbidden(Actor.HUB, '서비스는 관리자가 더해요');
    return this.look(actor, req);
  }

  private async look(actor: Actor, { ask }: FindConnectInput): Promise<ConnectFoundView> {
    const [added, syncedAt] = await Promise.all([
      this.sql<Added[]>`
        SELECT name, url FROM task.external_tools WHERE space_id = ${actor.requireSpace()}`,
      this.copies.syncedAt(),
    ]);
    const match = ServiceMatch.of(ask, await this.servers(ask, syncedAt !== null));
    const official =
      ConnectQuery.preset(ask, added) ??
      (match.official && ConnectQuery.listed(match.official, match.sure, added)) ??
      (await this.asked(ask, added));
    return new ConnectFoundView({
      query: ask.text,
      title: ask.title,
      official,
      others: match.others.map((s) => ConnectQuery.listed(s, false, added)),
      site: ask.site,
      syncedAt,
    });
  }

  /** 사본에서. 아직 다 받지 않았으면 레지스트리에 묻고, 닿지 않으면 받은 데까지로 */
  private async servers(ask: ServiceAsk, whole: boolean): Promise<RegistryServer[]> {
    const copied = await this.copies.search(ask.words, ask.domains);
    const [word] = ask.words;
    if (whole || copied.length > 0 || !word || word.length < 3) return copied;
    try {
      const { servers } = RegistryServer.page(await this.registry.search(word));
      return servers.filter((s) => s.active && s.url !== null);
    } catch (error) {
      if (error instanceof DomainError) return copied;
      throw error;
    }
  }

  private static preset(ask: ServiceAsk, added: readonly Added[]): ConnectWay | null {
    const preset = ConnectorPresets.ALL.find((p) => p.key === ask.preset);
    if (!preset) return null;
    const host = new URL(preset.url).hostname;
    return {
      from: 'preset',
      id: preset.key,
      title: preset.title,
      does: preset.does,
      publisher: ask.domains[0] ?? host,
      host,
      official: true,
      login: preset.auth === 'oauth' ? 'oauth' : 'key',
      setup: preset.setup ?? null,
      added: added.some((a) => a.name === preset.name || a.url === preset.url),
    };
  }

  private static listed(
    server: RegistryServer,
    official: boolean,
    added: readonly Added[],
  ): ConnectWay {
    return {
      from: 'list',
      id: server.name,
      title: server.title,
      does: server.description,
      publisher: server.publisher,
      host: server.host ?? '',
      official,
      // Authorization만 적은 것은 로그인으로도 붙는 곳이 많아 더할 때 물어서 정한다
      login: server.headers.some((h) => !/^authorization$/i.test(h)) ? 'key' : null,
      setup: null,
      added: added.some((a) => a.url === server.url),
    };
  }

  /** 그 도메인의 mcp.에 차례로 묻는다. 넣은 주소가 아는 서비스의 것이 아니면 공식이라고 하지 않는다 */
  private async asked(ask: ServiceAsk, added: readonly Added[]): Promise<ConnectWay | null> {
    const said = await Promise.all(ask.guesses.map((url) => this.mcp.ask(url)));
    const at = said.findIndex((s) => s !== null);
    const url = ask.guesses[at];
    if (url === undefined) return null;
    const { hostname: host } = new URL(url);
    const domain = ask.domains.find((d) => RegistryServer.under(host, d)) ?? host;
    return {
      from: 'address',
      id: url,
      title: ask.title ?? domain,
      does: '',
      publisher: domain,
      host,
      official: ask.isKnown,
      login: said[at] === 'open' ? 'open' : null,
      setup: null,
      added: added.some((a) => a.url === url),
    };
  }
}
