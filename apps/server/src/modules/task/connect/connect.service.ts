import { Injectable } from '@nestjs/common';
import { type Actor, NotFound, RuleViolation } from '../../platform';
import type { ExternalTool } from '../external-tool/external-tool';
import { AddPresetInput } from '../external-tool/external-tool.input';
import { ExternalToolService } from '../external-tool/external-tool.service';
import { ExternalToolUrl } from '../external-tool/external-tool-url.policy';
import { OAuthGateway } from '../external-tool/oauth.gateway';
import { OAuthMetadata } from '../external-tool/oauth-metadata.policy';
import { RegistryCopyQuery } from '../tool-finder/registry-copy.query';
import { RegistryServer } from '../tool-finder/registry-server.policy';
import { ToolRegistryGateway } from '../tool-finder/tool-registry.gateway';
import type { AddConnectInput } from './connect.input';
import { McpAskGateway } from './mcp-ask.gateway';
import { ServiceAsk } from './service-ask.policy';

// 찾은 연결 더하기 (docs/MCP.md 13장). 관리자만. 주소에 직접 물어 로그인 방식을 정한 뒤 MCP로 넣는다.
// 저장은 ExternalToolService 하나가 한다: 여기서는 바깥에 묻기만 한다 (트랜잭션 밖)
@Injectable()
export class ConnectService {
  constructor(
    private readonly tools: ExternalToolService,
    private readonly copies: RegistryCopyQuery,
    private readonly registry: ToolRegistryGateway,
    private readonly mcp: McpAskGateway,
    private readonly oauth: OAuthGateway,
  ) {}

  async add(actor: Actor, req: AddConnectInput): Promise<ExternalTool> {
    actor.assertOwner();
    if (req.from === 'preset')
      return this.tools.addPreset(actor, AddPresetInput.from(req.id, { requestId: req.requestId }));
    const server = req.from === 'list' ? await this.listed(req.id) : null;
    const url = ExternalToolUrl.check(server?.url ?? req.id);
    const said = await this.mcp.ask(url);
    if (said === null && !server)
      throw new RuleViolation('MCP 주소가 아니거나 답하지 않아요. 주소를 확인해 주세요');
    const host = new URL(url).hostname;
    const known = ServiceAsk.read(host).title;
    const [header] = server?.headers ?? [];
    const key = said === 'open' ? null : (header ?? 'Authorization');
    const bearer = header === undefined || /^authorization$/i.test(header);
    const login = said !== 'open' && bearer && (await this.signsIn(url));
    return this.tools.addFound(actor, {
      requestId: req.requestId,
      name: ConnectService.nameOf(server, host),
      fields: {
        title: (server?.title ?? known ?? ServiceAsk.rootOf(host)).slice(0, 60),
        url,
        auth: login ? 'oauth' : 'header',
        header_name: login ? null : (header ?? key),
      },
    });
  }

  private async listed(name: string): Promise<RegistryServer> {
    const copied = await this.copies.one(name);
    if (copied) return copied;
    const { servers } = RegistryServer.page(await this.registry.search(name));
    const found = servers.find((s) => s.name === name && s.active && s.url !== null);
    if (!found) throw new NotFound('목록에서 사라진 MCP예요. 다시 찾아 주세요');
    return found;
  }

  /** OAuth 로그인을 여는 주소인가: 로그인 서버의 정보를 내놓는다 */
  private async signsIn(url: string): Promise<boolean> {
    try {
      const resource = await this.oauth.firstJson(OAuthMetadata.resourceUrls(url));
      const { issuer } = OAuthMetadata.resource(resource, url);
      return (await this.oauth.firstJson(OAuthMetadata.serverUrls(issuer))) !== null;
    } catch {
      return false;
    }
  }

  /** 러너 안의 이름: 회사가 올린 것은 도메인의 이름, 아니면 레지스트리 이름의 끝 */
  private static nameOf(server: RegistryServer | null, host: string): string {
    const root = ServiceAsk.rootOf(host).split('.')[0] ?? '';
    const own =
      server === null || (server.domain !== null && server.officialOf(ServiceAsk.rootOf(host)));
    const raw = own ? root : (server.name.split('/')[1] ?? root);
    const slug = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+|-+$/g, '')
      .slice(0, 26);
    return slug.length >= 2 ? slug : `mcp-${slug}`.replace(/-$/, '');
  }
}
