import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import { HubSessionsView } from './hub-sessions.view';

// 앱의 세션 탭 읽기 (L1 2026-12-20, docs/허브.md 5k). 표가 아니라 연결 메모리(HubLinks)에서 읽는다. 그 컴퓨터의 주인만
@Injectable()
export class HubSessionsQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly hubs: HubQuery,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  async view(actor: Actor, hubId: string): Promise<HubSessionsView> {
    actor.assertPerson();
    await this.hubs.gateOf(actor, hubId);
    const kept = this.links.sessionsOf(hubId);
    return new HubSessionsView(this.links.online(hubId), kept?.state ?? null, kept?.at ?? null);
  }
}
