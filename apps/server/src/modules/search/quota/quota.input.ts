import { BaseRequest } from '../../platform';
import { Quota } from './quota';

// 횟수 설정 입력 { freeTotal, weekly, spaceDaily, lettersAuto, subscriptionsMax, collectsDaily, requestsOpen, version } (version 0: 아직 저장한 적 없는 기본값)
export class QuotaInput extends BaseRequest {
  private constructor(
    readonly freeTotal: number,
    readonly weekly: number,
    readonly spaceDaily: number,
    readonly lettersAuto: boolean,
    readonly subscriptionsMax: number,
    readonly collectsDaily: number,
    readonly requestsOpen: number,
    readonly version: number,
  ) {
    super();
  }

  static from(raw: unknown): QuotaInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new QuotaInput(
          f.integer('freeTotal', 0, Quota.FREE_MAX),
          f.integer('weekly', 0, Quota.WEEKLY_MAX),
          f.integer('spaceDaily', 0, Quota.DAILY_MAX),
          f.boolean('lettersAuto'),
          f.integer('subscriptionsMax', 0, Quota.SUBSCRIPTIONS_MAX),
          f.integer('collectsDaily', 0, Quota.COLLECTS_MAX),
          f.integer('requestsOpen', 0, Quota.REQUESTS_MAX),
          f.integer('version', 0, 2_000_000_000),
        ),
    );
  }
}
