import { Rule, TableRepository } from '../../platform';
import { subscriptions } from '../search.schema';
import type { SubscriptionRow } from '../search.tables';
import { Subscription } from './subscription';

// search.subscriptions ↔ Subscription. 한 사람의 구독 수를 셀 때는 그 사람을 advisory 잠금으로 줄 세운다
export class SubscriptionRepository extends TableRepository<SubscriptionRow, Subscription> {
  protected readonly table = subscriptions;
  protected readonly noun = '구독';

  protected toEntity(row: SubscriptionRow): Subscription {
    return Subscription.restore(row);
  }

  /** 한 사람의 구독 셈을 줄 세운다 (두 구독하기가 같은 마지막 자리를 함께 쓰지 못하게) */
  async lockReader(readerId: string): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.subscriptions:${readerId}`}, 0))`;
  }

  /** 살아 있는 되풀이 구독 수 · 끝나지 않은 요청 글 수 */
  async counts(readerId: string): Promise<{ recurring: number; requests: number }> {
    const [row] = await this.sql<{ recurring: number; requests: number }[]>`
      SELECT count(*) FILTER (WHERE cadence <> 'once')::int AS recurring,
             count(*) FILTER (WHERE cadence = 'once')::int AS requests
      FROM search.subscriptions WHERE reader_id = ${readerId} AND status = 'active'`;
    return { recurring: row?.recurring ?? 0, requests: row?.requests ?? 0 };
  }

  /** 같은 질문 열쇠의 살아 있는 되풀이 구독 (같은 것을 두 번 구독하지 않게) */
  sameKey(readerId: string, key: string): Promise<Subscription | null> {
    return this.findOne({ reader_id: readerId, key, status: 'active', cadence: Rule.not('once') });
  }

  /** 아무 공간에서나 id로 (해지 링크: 공간을 모른다) */
  async byId(id: string): Promise<Subscription | null> {
    return this.findOne({ id }, { lock: true });
  }
}
