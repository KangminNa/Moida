import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { type SiteFlowLine, SiteFlowListView } from './site-flow.view';

// 앱이 새것을 확인하는 사이트 읽기 (docs/허브.md 8p장). 스케줄 화면처럼 관리자만
@Injectable()
export class SiteFlowQuery extends BaseQuery {
  async list(actor: Actor): Promise<SiteFlowListView> {
    actor.assertOwner();
    const rows = await this.sql<SiteFlowLine[]>`
      SELECT f.*, h.name AS hub_name FROM hub.site_flows f JOIN hub.hubs h ON h.id = f.hub_id
      WHERE f.space_id = ${actor.requireSpace()} AND f.removed_at IS NULL
      ORDER BY f.id LIMIT 200`;
    return new SiteFlowListView(rows);
  }
}
