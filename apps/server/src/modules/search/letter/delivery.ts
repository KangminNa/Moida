import { BaseEntity, TableEntity } from '../../platform';
import type { DeliveryNew, DeliveryRow } from '../search.tables';

// 보내기 한 줄 (search.deliveries, docs/검색.md 13d): 회차 하나 · 구독 하나. 주소는 적지 않고 보낼 때 가입한 사람에서 읽는다.
//   pending → sent, 메일 서버가 실패하면 3번까지 다시 → failed, 탈퇴 · 그만둔 구독이면 skipped.
// 잡을 때 claimed_at을 적어 두 반복 작업이 같은 줄을 함께 보내지 않게 한다 (CLAIM_MS가 지나면 다시 잡는다).
// 메일 한도에 막히면(blocked) 횟수를 세지 않고 pending으로 돌려 다음 차례에 보낸다
export class Delivery extends TableEntity<DeliveryRow, DeliveryNew> {
  static readonly TRIES_MAX = 3;
  static readonly CLAIM_MS = 10 * 60_000;

  static open(
    fields: { spaceId: string; issueId: string; subscriptionId: string; readerId: string },
    now: Date,
  ): Delivery {
    return new Delivery(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        issue_id: fields.issueId,
        subscription_id: fields.subscriptionId,
        reader_id: fields.readerId,
        status: 'pending',
        tries: 0,
        error: '',
        claimed_at: null,
        sent_at: null,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: DeliveryRow): Delivery {
    return new Delivery(row);
  }

  get issueId(): string {
    return this.row.issue_id;
  }

  get subscriptionId(): string {
    return this.row.subscription_id;
  }

  get readerId(): string {
    return this.row.reader_id;
  }

  /** 아직 보낼 줄인가 (다시 해 볼 실패 포함) */
  get pending(): boolean {
    return this.row.status === 'pending';
  }

  claim(now: Date): void {
    this.put('claimed_at', now);
  }

  sent(now: Date): void {
    this.put('status', 'sent');
    this.put('sent_at', now);
    this.put('claimed_at', null);
  }

  /** 한도에 막힘: 세지 않고 다음 차례에 */
  blocked(): void {
    this.put('claimed_at', null);
  }

  /** 메일 서버의 실패 (주소는 싣지 않은 글) */
  failed(error: string): void {
    const tries = this.row.tries + 1;
    this.put('tries', tries);
    this.put('error', error.slice(0, 300));
    this.put('claimed_at', null);
    if (tries >= Delivery.TRIES_MAX) this.put('status', 'failed');
  }

  /** 받을 사람이 없다 (탈퇴 · 그만둔 구독) */
  skip(): void {
    this.put('status', 'skipped');
    this.put('claimed_at', null);
  }
}
