import type { FollowPlace, FollowPush, FollowPushAsk, FollowWork, Sql } from '../../platform';
import type { HubRelay } from '../link/hub-relay';
import { Push } from './push';
import { PushRepository } from './push.repository';

/**
 * 고친 커밋의 올리기를 부탁받는 창구 (O6a, platform ChatFollows에 등록). 부르는 쪽의 트랜잭션에 한 줄을 남기고
 * 연결을 쥔 서버를 깨운다. 아직 올리지 못했으면 물을 때마다 다시 깨운다
 */
export class PushDesk {
  constructor(private readonly relay: HubRelay) {}

  async push(
    sql: Sql,
    spaceId: string,
    at: FollowPlace,
    requestId: string,
    ask: FollowPushAsk & FollowWork,
  ): Promise<FollowPush> {
    const store = new PushRepository(sql);
    const before = await store.lockRequest(spaceId, requestId);
    const push = before ?? Push.open(spaceId, at, requestId, ask, new Date());
    if (!before) await store.save(push);
    if (push.waiting) await this.relay.call(spaceId, push.hubId, sql);
    return push.state;
  }

  async ownedBy(sql: Sql, hubId: string, deviceId: string): Promise<boolean> {
    const found = await sql`
      SELECT 1 FROM hub.hubs WHERE id = ${hubId} AND device_id = ${deviceId}`;
    return found.length > 0;
  }

  async drop(sql: Sql, spaceId: string, requestId: string): Promise<void> {
    const store = new PushRepository(sql);
    const push = await store.lockRequest(spaceId, requestId);
    if (!push?.waiting) return;
    push.refused('dropped', new Date());
    await store.save(push);
  }
}
