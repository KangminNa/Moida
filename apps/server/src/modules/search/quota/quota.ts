import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { QuotaNew, QuotaRow } from '../search.tables';
import { type QuotaNumbers, QuotaRules } from './quota.policy';
import { QuotaView } from './quota.view';

// 공간의 횟수 설정 (search.quota, 공간마다 한 줄, docs/검색.md 13b). 줄이 없으면 기본값으로 연다. 관리자만 바꾼다 (낙관적 잠금)
export class Quota extends TableEntity<QuotaRow, QuotaNew> {
  static readonly FREE_MAX = 10_000;
  static readonly WEEKLY_MAX = 1_000;
  static readonly DAILY_MAX = 100_000;
  static readonly SUBSCRIPTIONS_MAX = 20;
  static readonly COLLECTS_MAX = 1_000;
  static readonly REQUESTS_MAX = 20;

  /** 기본값으로 (아직 저장 전) */
  static fresh(spaceId: string, now: Date): Quota {
    const d = QuotaRules.DEFAULTS;
    return new Quota(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        free_total: d.freeTotal,
        weekly: d.weekly,
        space_daily: d.spaceDaily,
        letters_auto: d.lettersAuto,
        subscriptions_max: d.subscriptionsMax,
        collects_daily: d.collectsDaily,
        requests_open: d.requestsOpen,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: QuotaRow): Quota {
    return new Quota(row);
  }

  /** 기본값 줄의 판은 0으로 본다 (화면은 0을 들고 처음 저장한다) */
  get seenVersion(): number {
    return this.isNew ? 0 : this.row.version;
  }

  get numbers(): QuotaNumbers {
    return {
      freeTotal: this.row.free_total,
      weekly: this.row.weekly,
      spaceDaily: this.row.space_daily,
      lettersAuto: this.row.letters_auto,
      subscriptionsMax: this.row.subscriptions_max,
      collectsDaily: this.row.collects_daily,
      requestsOpen: this.row.requests_open,
    };
  }

  change(n: QuotaNumbers, now: Date): void {
    Quota.range(n.freeTotal, Quota.FREE_MAX, '무료 횟수');
    Quota.range(n.weekly, Quota.WEEKLY_MAX, '주마다 횟수');
    Quota.range(n.spaceDaily, Quota.DAILY_MAX, '하루 새 글');
    Quota.range(n.subscriptionsMax, Quota.SUBSCRIPTIONS_MAX, '사람마다 구독');
    Quota.range(n.collectsDaily, Quota.COLLECTS_MAX, '하루 수집');
    Quota.range(n.requestsOpen, Quota.REQUESTS_MAX, '사람마다 요청 글');
    this.put('free_total', n.freeTotal);
    this.put('weekly', n.weekly);
    this.put('space_daily', n.spaceDaily);
    this.put('letters_auto', n.lettersAuto);
    this.put('subscriptions_max', n.subscriptionsMax);
    this.put('collects_daily', n.collectsDaily);
    this.put('requests_open', n.requestsOpen);
    this.put('updated_at', now);
  }

  view(): QuotaView {
    return new QuotaView(this.row, this.seenVersion);
  }

  private static range(value: number, max: number, name: string): void {
    if (!Number.isInteger(value) || value < 0 || value > max)
      throw new RuleViolation(`${name}는 0~${max}이에요`);
  }
}
