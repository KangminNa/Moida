import { Injectable } from '@nestjs/common';
import {
  type Actor,
  Conflict,
  Database,
  EntityService,
  RuleViolation,
  type Sql,
} from '../../platform';
import { Hub } from '../computer/hub';
import { HubLinks } from '../link/hub-links';
import { SiteApi } from './site-api';
import type { SiteApiInput, SiteApiOffInput } from './site-api.input';
import { SiteApiQuery } from './site-api.query';
import { SiteApiRepository } from './site-api.repository';

// 앱이 배운 읽기 API 받아 두기 (2026-12-26, docs/허브.md 8o장). 받아 적으면 그 앱에 목록을 돌려보내 맞춘다
@Injectable()
export class SiteApiService extends EntityService<SiteApi> {
  constructor(
    db: Database,
    private readonly links: HubLinks,
    private readonly apis: SiteApiQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): SiteApiRepository {
    return new SiteApiRepository(tx);
  }

  async save(actor: Actor, hubId: string, input: SiteApiInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = new Date();
      const { id, given } = input;
      const old = await store.lockOrNull(spaceId, id);
      if (old && old.hubId !== hubId) throw new Conflict('다른 컴퓨터의 API예요');
      const same = await store.lockName(hubId, given.site, given.name);
      if (same && same.id !== id) {
        same.remove(now);
        await store.save(same);
      }
      if ((!old || old.removed) && (await store.countOf(hubId)) >= SiteApi.MAX)
        throw new RuleViolation(`API는 컴퓨터마다 ${SiteApi.MAX}개까지예요`).because('too_many');
      old?.relearn(given, now);
      await store.save(old ?? SiteApi.learn(spaceId, hubId, id, given, now));
    });
    await this.push(actor, hubId);
  }

  /** 사람이 앱에서 지웠다. 이미 없으면 그대로 둔다 */
  async remove(actor: Actor, hubId: string, input: SiteApiOffInput): Promise<void> {
    Hub.deviceOf(actor);
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const old = await store.lockOrNull(actor.requireSpace(), input.id);
      if (!old || old.hubId !== hubId) return;
      old.remove(new Date());
      await store.save(old);
    });
    await this.push(actor, hubId);
  }

  private async push(actor: Actor, hubId: string): Promise<void> {
    this.links.send(hubId, 'apis', (await this.apis.hubApis(actor, hubId)).toJSON());
  }
}
