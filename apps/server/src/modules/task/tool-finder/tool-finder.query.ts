import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database } from '../../platform';
import { RegistryCopyQuery } from './registry-copy.query';
import { RegistryServer } from './registry-server.policy';
import type { FindToolInput } from './tool-finder.input';
import { ToolFinder } from './tool-finder.policy';
import { FoundToolsView } from './tool-finder.view';
import { ToolRegistryGateway } from './tool-registry.gateway';

// 도구 찾기 (MCP find_tool, 작업 토큰, 2026-11-24): 공식 MCP 레지스트리를 서버가 대신 찾고, 공식 · 제3자 · 로컬 실행용을 가른다.
// 붙이지는 않는다: 에이전트가 후보로 propose_tool(원격 MCP) · propose_api(API 정의서)를 내고 관리자가 승인한다.
// 매일 받는 사본(2027-01-01)에서 먼저 찾고, 없을 때만 레지스트리에 묻는다 (레지스트리의 찾기는 이름만 본다)
@Injectable()
export class ToolFinderQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly registry: ToolRegistryGateway,
    private readonly copies: RegistryCopyQuery,
  ) {
    super(db);
  }

  async find(actor: Actor, req: FindToolInput): Promise<FoundToolsView> {
    actor.assertCan(Actor.AGENT);
    const domain = ToolFinder.domainOf(req.domain);
    const words = req.query.split(/\s+/).filter(Boolean);
    const known = await this.copies.search(words, domain === null ? [] : [domain]);
    const servers =
      known.length > 0 ? known : RegistryServer.page(await this.registry.search(req.query)).servers;
    return new FoundToolsView(req.query, domain, ToolFinder.candidates(servers, domain));
  }
}
