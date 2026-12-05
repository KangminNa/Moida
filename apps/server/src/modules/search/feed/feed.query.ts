import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import type { FeedRow } from '../search.tables';
import { FeedListView, FeedView } from './feed.view';

// API 수집 읽기 (docs/검색.md 13f): 관리자의 목록, 오늘 돌 것 (켠 API · 켠 주제 칸 · 오늘 아직 안 돈 것)
@Injectable()
export class FeedQuery extends BaseQuery {
  async list(actor: Actor): Promise<FeedListView> {
    actor.assertOwner();
    const rows = await this.sql<(FeedRow & { category: string; region: string })[]>`
      SELECT f.*, t.category, t.region FROM search.feeds f JOIN search.topics t ON t.id = f.topic_id
      WHERE f.space_id = ${actor.requireSpace()}
      ORDER BY f.status, t.category, f.name LIMIT 200`;
    return new FeedListView(rows.map((r) => new FeedView(r, r)));
  }

  /** 오늘(slot) 아직 돌지 않은 켠 API (켠 주제 칸의 것만) */
  async due(actor: Actor, spaceId: string, slot: string): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ id: string }[]>`
      SELECT f.id FROM search.feeds f JOIN search.topics t ON t.id = f.topic_id
      WHERE f.space_id = ${spaceId} AND f.status = 'active' AND t.status = 'active'
        AND f.last_slot IS DISTINCT FROM ${slot}::date
      ORDER BY f.last_run_at NULLS FIRST, f.id LIMIT 100`;
    return rows.map((r) => r.id);
  }

  /** API 수집이 있는 공간 */
  async spaces(actor: Actor): Promise<string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ space_id: string }[]>`
      SELECT DISTINCT space_id FROM search.feeds WHERE status = 'active'`;
    return rows.map((r) => r.space_id);
  }
}
