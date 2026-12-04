import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  SUBSCRIPTION_CADENCE,
  SUBSCRIPTION_FORMAT,
  type SubscriptionNew,
  type SubscriptionRow,
} from '../search.tables';
import { SubscriptionView } from './subscription.view';

// 구독 (search.subscriptions, docs/검색.md 13d): 질문 글 하나 + 때(매일 · 매주 · 한 번) + 모양(뉴스레터 · 목록 · 일정).
// 회차마다 질문을 다시 읽어 지난 회차 뒤에 새로 생긴 카드만 보낸다. 한 번(once)은 요청 글(13e): 그 수집이 끝나면 한 통 보내고 done.
// 사람마다 살아 있는 구독 수는 quota.subscriptions_max가 정하고 (서비스가 센다), 요청 글은 requests_open으로 따로 센다
export class Subscription extends TableEntity<SubscriptionRow, SubscriptionNew> {
  static open(
    fields: {
      spaceId: string;
      readerId: string;
      q: string;
      key: string;
      category: string;
      region: string;
      cadence: string;
      format: string;
      collectId: string | null;
    },
    now: Date,
  ): Subscription {
    if (!ValueList.has(SUBSCRIPTION_CADENCE, fields.cadence))
      throw new RuleViolation('때는 daily · weekly 중 하나예요');
    if (!ValueList.has(SUBSCRIPTION_FORMAT, fields.format))
      throw new RuleViolation('모양은 newsletter · list · calendar 중 하나예요');
    if ((fields.cadence === 'once') !== (fields.collectId !== null))
      throw new RuleViolation('한 번 받기는 요청 글에만 있어요');
    return new Subscription(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        reader_id: fields.readerId,
        q: fields.q,
        key: fields.key,
        category: fields.category,
        region: fields.region,
        cadence: fields.cadence,
        format: fields.cadence === 'once' ? 'newsletter' : fields.format,
        collect_id: fields.collectId,
        status: 'active',
        created_at: now,
        stopped_at: null,
      },
      true,
    );
  }

  static restore(row: SubscriptionRow): Subscription {
    return new Subscription(row);
  }

  get readerId(): string {
    return this.row.reader_id;
  }

  get active(): boolean {
    return this.row.status === 'active';
  }

  /** 때 · 모양 바꾸기 (살아 있는 되풀이 구독만) */
  change(cadence: string, format: string): void {
    if (!this.active || this.row.cadence === 'once') throw new Conflict('바꿀 수 없는 구독이에요');
    if (!ValueList.has(SUBSCRIPTION_CADENCE, cadence) || cadence === 'once')
      throw new RuleViolation('때는 daily · weekly 중 하나예요');
    if (!ValueList.has(SUBSCRIPTION_FORMAT, format))
      throw new RuleViolation('모양은 newsletter · list · calendar 중 하나예요');
    this.put('cadence', cadence);
    this.put('format', format);
  }

  /** 그만 받기 (본인 · 해지 링크 · 탈퇴). 이미 그만두었으면 그대로 */
  stop(now: Date): void {
    if (!this.active) return;
    this.put('status', 'stopped');
    this.put('stopped_at', now);
  }

  /** 요청 글의 한 통을 보냈다 */
  finish(now: Date): void {
    if (!this.active) return;
    this.put('status', 'done');
    this.put('stopped_at', now);
  }

  view(): SubscriptionView {
    return new SubscriptionView(this.row);
  }
}
