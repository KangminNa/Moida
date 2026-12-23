import { Injectable } from '@nestjs/common';
import { Actor, Database, EntityService, Forbidden, type Sql } from '../../platform';
import { Hub } from '../computer/hub';
import { HubQuery } from '../computer/hub.query';
import { HubRepository } from '../computer/hub.repository';
import type { HubView } from '../computer/hub.view';
import { HubLinks } from '../link/hub-links';
import { HubGrant } from './hub-grant';
import type { GrantIdInput, GrantInput } from './hub-grant.input';
import { HubGrantRepository } from './hub-grant.repository';

// 허브 권한 쓰기 (H1 2026-12-17, 원칙 7: 권한은 사람). 주기 · 거두기 · 다시 켜기는 그 컴퓨터의 주인(웹)만 (O5a),
// "여기서 끄기"는 그 허브 앱만 (그 컴퓨터의 사람). 바뀌면 연결된 허브에 바로 알린다
@Injectable()
export class HubGrantService extends EntityService<HubGrant> {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  protected store(tx: Sql): HubGrantRepository {
    return new HubGrantRepository(tx);
  }

  /** 권한을 준다. 같은 손 · 대상의 살아 있는 권한이 있으면 거두고 새로 준다 (읽기 → 쓰기처럼 바꾸기) */
  async grant(actor: Actor, req: GrantInput): Promise<HubView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      actor.assertOwns((await new HubRepository(tx).lock(spaceId, req.hubId)).ownerId);
      const now = new Date();
      const grant = HubGrant.open(spaceId, req.hubId, req.hand, req.target, req.mode, now);
      const grants = this.store(tx);
      for (const before of await grants.liveLike(grant)) {
        before.revoke(now);
        await grants.save(before);
      }
      await grants.save(grant);
    });
    return this.pushState(actor, req.hubId);
  }

  async revoke(actor: Actor, req: GrantIdInput): Promise<HubView> {
    actor.assertPerson();
    return this.edit(actor, req.grantId, (g) => g.revoke(new Date()));
  }

  /** 그 컴퓨터에서 끈 것을 다시 켠다 (웹에서만) */
  async restore(actor: Actor, req: GrantIdInput): Promise<HubView> {
    actor.assertPerson();
    return this.edit(actor, req.grantId, (g) => g.turnOn());
  }

  /** 그 컴퓨터의 사람이 껐다 (허브의 grant.off). 그 허브의 권한만 */
  async localOff(actor: Actor, hubId: string, req: GrantIdInput): Promise<HubView> {
    Hub.deviceOf(actor);
    return this.edit(actor, req.grantId, (g) => {
      if (!g.belongsTo(hubId)) throw new Forbidden(Actor.HUB, '이 허브의 권한이 아니에요');
      g.turnOffLocally(new Date());
    });
  }

  private async edit(actor: Actor, grantId: string, act: (g: HubGrant) => void): Promise<HubView> {
    const hubId = await this.transaction(async (tx) => {
      const grants = this.store(tx);
      const grant = await grants.lock(actor.requireSpace(), grantId);
      if (actor.kind !== 'device')
        actor.assertOwns((await new HubRepository(tx).load(grant.spaceId, grant.hubId)).ownerId);
      act(grant);
      await grants.save(grant);
      return grant.hubId;
    });
    return this.pushState(actor, hubId);
  }

  private async pushState(actor: Actor, hubId: string): Promise<HubView> {
    const view = await this.hubs.one(actor, hubId);
    this.links.sendState(hubId, view);
    return view;
  }
}
