import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound } from '../../platform';
import type { HubRow, SiteApiRow } from '../hub.tables';
import { HubSiteApisView } from './site-api.view';

// 배운 읽기 API 읽기 (2026-12-26, docs/허브.md 8o장). 그 컴퓨터의 앱만 자기 것을 받는다
@Injectable()
export class SiteApiQuery extends BaseQuery {
  async hubApis(actor: Actor, hubId: string): Promise<HubSiteApisView> {
    const spaceId = actor.requireSpace();
    const [hub] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${spaceId}`;
    if (!hub) throw new NotFound('허브를 찾을 수 없어요');
    if (actor.kind !== 'device' || !actor.can(Actor.HUB) || hub.device_id !== actor.id)
      throw new Forbidden(Actor.HUB);
    const rows = await this.sql<SiteApiRow[]>`
      SELECT * FROM hub.site_apis WHERE hub_id = ${hubId} AND removed_at IS NULL
      ORDER BY site, name`;
    const version = createHash('sha256')
      .update(JSON.stringify(rows.map((r) => [r.id, r.version])))
      .digest('hex')
      .slice(0, 16);
    return new HubSiteApisView(version, rows);
  }
}
