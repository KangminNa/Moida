import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, MemberActor } from '../../platform';
import { QuotaQuery } from '../quota/quota.query';
import type { CollectRow, SubscriptionRow } from '../search.tables';
import { SubscriptionListView, SubscriptionView } from './subscription.view';

/** 내 구독 목록의 한 줄 */
type MineRow = Pick<
  SubscriptionRow,
  'id' | 'q' | 'cadence' | 'format' | 'status' | 'version' | 'created_at' | 'stopped_at'
> & { collect_status: CollectRow['status'] | null; collect_cards: number | null };

// 내 구독 읽기 (docs/검색.md 13d · 13e): 살아 있는 되풀이 구독과 요청한 글(최근 20개, 수집 상태와 함께) · 한도
@Injectable()
export class SubscriptionQuery extends BaseQuery {
  private static readonly REQUESTS = 20;

  constructor(
    db: Database,
    private readonly quota: QuotaQuery,
  ) {
    super(db);
  }

  async mine(actor: Actor): Promise<SubscriptionListView> {
    const me = MemberActor.require(actor);
    const rows = await this.sql<MineRow[]>`
      (SELECT s.id, s.q, s.cadence, s.format, s.status, s.version, s.created_at, s.stopped_at,
              NULL::text AS collect_status, NULL::int AS collect_cards
       FROM search.subscriptions s
       WHERE s.reader_id = ${me.id} AND s.cadence <> 'once' AND s.status = 'active'
       ORDER BY s.created_at DESC)
      UNION ALL
      (SELECT s.id, s.q, s.cadence, s.format, s.status, s.version, s.created_at, s.stopped_at,
              c.status AS collect_status, c.cards AS collect_cards
       FROM search.subscriptions s JOIN search.collects c ON c.id = s.collect_id
       WHERE s.reader_id = ${me.id} AND s.cadence = 'once'
       ORDER BY s.created_at DESC LIMIT ${SubscriptionQuery.REQUESTS})`;
    const view = (r: MineRow) =>
      new SubscriptionView(
        r,
        r.collect_status === null
          ? null
          : { status: r.collect_status, cards: r.collect_cards ?? 0 },
      );
    const n = await this.quota.numbers(me.memberSpaceId);
    return new SubscriptionListView(
      rows.filter((r) => r.cadence !== 'once').map(view),
      rows.filter((r) => r.cadence === 'once').map(view),
      { subscriptionsMax: n.subscriptionsMax, requestsOpen: n.requestsOpen },
    );
  }
}
