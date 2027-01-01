import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery } from '../../platform';
import type { ExternalToolRow } from '../task.tables';
import { RegistryServer } from '../tool-finder/registry-server.policy';
import { KnownServicesView } from './known-services.view';
import { ServiceAsk } from './service-ask.policy';

// 아는 서비스의 목록 (docs/MCP.md 13.9): 둘러보기와 앱의 "자주 쓰는 곳"이 쓴다.
// 어느 사이트를 쓰는지 앱에서 받지 않고, 서버가 아는 도메인을 모두 주어 앱이 그 컴퓨터 안에서 맞춘다
@Injectable()
export class KnownServicesQuery extends BaseQuery {
  async list(actor: Actor): Promise<KnownServicesView> {
    actor.assertOwner();
    return this.known(actor);
  }

  /** Moida 앱. 팀원의 앱도 이름을 쓴다 (더하기는 관리자) */
  async listHere(actor: Actor): Promise<KnownServicesView> {
    actor.assertCan(Actor.HUB);
    return this.known(actor);
  }

  private async known(actor: Actor): Promise<KnownServicesView> {
    const rows = await this.sql<Pick<ExternalToolRow, 'url'>[]>`
      SELECT url FROM task.external_tools WHERE space_id = ${actor.requireSpace()}`;
    const hosts = rows.flatMap((r) => URL.parse(r.url)?.hostname ?? []);
    const services = ServiceAsk.SERVICES.map(({ key, title, domains, kind, does }) => ({
      ...{ key, title, domains, kind: kind ?? null, does: does ?? '' },
      added: hosts.some((h) => domains.some((d) => RegistryServer.under(h, d))),
    }));
    return new KnownServicesView(ServiceAsk.KINDS, services);
  }
}
