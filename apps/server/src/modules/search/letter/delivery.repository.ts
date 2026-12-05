import { TableRepository } from '../../platform';
import { deliveries } from '../search.schema';
import type { DeliveryRow, IssueRow, SubscriptionRow } from '../search.tables';
import { Delivery } from './delivery';

/** 잡은 보내기 한 줄과 보낼 때 필요한 것 (주소는 메모리에서만) */
export interface Claimed {
  readonly delivery: Delivery;
  readonly email: string | null;
  readonly subscription: SubscriptionRow['status'];
  readonly issue: Pick<
    IssueRow,
    'id' | 'space_id' | 'key' | 'cadence' | 'subject' | 'markdown' | 'article_id'
  >;
}

// search.deliveries ↔ Delivery
export class DeliveryRepository extends TableRepository<DeliveryRow, Delivery> {
  protected readonly table = deliveries;
  protected readonly noun = '보내기';

  protected toEntity(row: DeliveryRow): Delivery {
    return Delivery.restore(row);
  }

  /** 넣는다. 같은 회차 · 같은 구독은 한 번만 */
  async keep(delivery: Delivery): Promise<void> {
    await this.sql`
      INSERT INTO search.deliveries ${this.sql(delivery.unsaved as never)}
      ON CONFLICT (issue_id, subscription_id) DO NOTHING`;
  }

  /**
   * 보낼 줄을 잡는다: 아직 잡히지 않았거나 잡은 지 오래된 pending (다른 쪽이 잠근 줄은 건너뛴다).
   * 받는 주소는 회원(account)에 있어 부르는 쪽이 platform MemberDirectory로 읽어 넘긴다 (탈퇴했으면 빠진다)
   */
  async claim(
    limit: number,
    now: Date,
    emailsOf: (memberIds: readonly string[]) => Promise<ReadonlyMap<string, string>>,
  ): Promise<Claimed[]> {
    const stale = new Date(now.getTime() - Delivery.CLAIM_MS);
    const rows = await this.sql<
      (DeliveryRow & {
        sub_status: SubscriptionRow['status'];
        i_key: string;
        i_cadence: IssueRow['cadence'];
        i_subject: string;
        i_markdown: string;
        i_article_id: string | null;
      })[]
    >`
      SELECT d.*, s.status AS sub_status, i.key AS i_key, i.cadence AS i_cadence,
             i.subject AS i_subject, i.markdown AS i_markdown, i.article_id AS i_article_id
      FROM search.deliveries d
      JOIN search.subscriptions s ON s.id = d.subscription_id
      JOIN search.issues i ON i.id = d.issue_id
      WHERE d.status = 'pending' AND (d.claimed_at IS NULL OR d.claimed_at < ${stale})
      ORDER BY d.created_at LIMIT ${limit}
      FOR UPDATE OF d SKIP LOCKED`;
    const emails = await emailsOf([...new Set(rows.map((r) => r.reader_id))]);
    return rows.map((r) => {
      const { sub_status, i_key, i_cadence, i_subject, i_markdown, i_article_id, ...row } = r;
      return {
        delivery: Delivery.restore(row),
        email: emails.get(row.reader_id) ?? null,
        subscription: sub_status,
        issue: {
          id: row.issue_id,
          space_id: row.space_id,
          key: i_key,
          cadence: i_cadence,
          subject: i_subject,
          markdown: i_markdown,
          article_id: i_article_id,
        },
      };
    });
  }

  /** 이 줄들 (잠금, 보낸 뒤 결과를 적을 때) */
  some(ids: readonly string[]): Promise<Delivery[]> {
    return this.find({ id: ids }, { lock: true });
  }

  /** 아직 끝나지 않은 줄이 남은 회차인가 */
  async open(issueId: string): Promise<boolean> {
    return this.exists(deliveries, { issue_id: issueId, status: 'pending' });
  }
}
