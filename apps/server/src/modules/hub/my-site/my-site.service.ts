import { Injectable } from '@nestjs/common';
import {
  Actor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubRepository } from '../computer/hub.repository';
import type { HubView } from '../computer/hub.view';
import { MySite } from './my-site';
import type { AddSiteInput, SiteIdInput } from './my-site.input';
import { MySiteRepository } from './my-site.repository';

// 사이트 더하기 · 빼기 (docs/MCP.md 13장). 그 컴퓨터를 쓰는 사람만: 웹에서는 컴퓨터의 주인, 앱에서는 자기 컴퓨터.
// 더했다고 권한이 생기지 않는다: 그 컴퓨터의 데스크톱 권한이 있어야 Moda가 연다
@Injectable()
export class MySiteService extends EntityService<MySite> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): MySiteRepository {
    return new MySiteRepository(tx);
  }

  async add(actor: Actor, req: AddSiteInput): Promise<HubView> {
    const hubId = req.hubId ?? (await this.hubs.ownId(actor));
    if (hubId === null) throw new NotFound('이 컴퓨터가 아직 서버에 없어요');
    await this.transaction(async (tx) => {
      await this.own(tx, actor, hubId);
      const site = MySite.open(actor.requireSpace(), hubId, req.name, req.url, new Date());
      const live = await this.store(tx).liveOf(hubId);
      if (live.some((s) => s.site === site.site))
        throw new Conflict(`이미 더한 사이트예요: ${site.site}`);
      if (live.length >= MySite.MAX)
        throw new RuleViolation(`사이트는 컴퓨터마다 ${MySite.MAX}개까지예요`);
      await this.store(tx).save(site);
    });
    return this.hubs.one(actor, hubId);
  }

  async remove(actor: Actor, req: SiteIdInput): Promise<HubView> {
    const hubId = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const site = await store.lock(actor.requireSpace(), req.siteId);
      await this.own(tx, actor, site.hubId);
      site.remove(new Date());
      await store.save(site);
      return site.hubId;
    });
    return this.hubs.one(actor, hubId);
  }

  /** 그 컴퓨터를 쓰는 사람인가. 같은 컴퓨터의 더하기는 줄을 선다 (수 · 겹침) */
  private async own(tx: Sql, actor: Actor, hubId: string): Promise<Hub> {
    const hub = await new HubRepository(tx).lock(actor.requireSpace(), hubId);
    if (actor.kind !== 'device') actor.assertOwns(hub.ownerId);
    else if (!actor.can(Actor.HUB) || (await this.hubs.ownId(actor)) !== hubId)
      throw new Forbidden(Actor.HUB, '이 컴퓨터의 사이트가 아니에요');
    return hub;
  }
}
