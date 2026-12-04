import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import type { GoldenRow } from '../search.tables';
import { Golden } from './golden';
import { GoldenListView, GoldenView } from './golden.view';

// 골든 질문 읽기 (docs/검색.md 6.2 · 13c). "쉼"은 읽을 때 계산한다: 꼭 나올 카드가 모두 만료 · 바뀌었으면 쉰다
@Injectable()
export class GoldenQuery extends BaseQuery {
  private static readonly LIST_MAX = 200;

  /** 목록 (관리자): 고른 것 → 후보 → 내린 것, 최근 것부터 */
  async list(actor: Actor): Promise<GoldenListView> {
    actor.assertOwner();
    const rows = await this.rowsWithRest(actor.requireSpace(), null);
    return new GoldenListView(
      rows.map((r) => new GoldenView(r, r.resting)),
      Golden.ACTIVE_MAX,
    );
  }

  /** 견주기에 쓰는 골든 질문: 고른 것 가운데 쉬지 않는 것 (서버 자신 · 관리자) */
  async live(actor: Actor, spaceId: string): Promise<GoldenRow[]> {
    actor.assertOwnerOrSystem();
    return (await this.rowsWithRest(spaceId, 'active')).filter((r) => !r.resting);
  }

  private rowsWithRest(
    spaceId: string,
    status: GoldenRow['status'] | null,
  ): Promise<(GoldenRow & { resting: boolean })[]> {
    return this.sql<(GoldenRow & { resting: boolean })[]>`
      SELECT g.*, NOT EXISTS (
        SELECT 1 FROM search.cards c
        WHERE c.id = ANY(g.must) AND c.replaced_by IS NULL AND (c.expires_at IS NULL OR c.expires_at > now())
      ) AS resting
      FROM search.goldens g
      WHERE g.space_id = ${spaceId} ${status === null ? this.sql`` : this.sql`AND g.status = ${status}`}
      ORDER BY CASE g.status WHEN 'active' THEN 0 WHEN 'candidate' THEN 1 ELSE 2 END, g.created_at DESC
      LIMIT ${GoldenQuery.LIST_MAX}`;
  }
}
