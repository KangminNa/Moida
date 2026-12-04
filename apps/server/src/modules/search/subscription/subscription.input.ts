import { BaseRequest, type RequestFields } from '../../platform';
import { SearchInput } from '../query/search.input';
import { SUBSCRIPTION_CADENCE, SUBSCRIPTION_FORMAT } from '../search.tables';

// 구독 입력 (docs/검색.md 13d). 가입한 사람만

/** 되풀이 구독의 때 */
const CADENCES = SUBSCRIPTION_CADENCE.filter((c) => c !== 'once');

/** 구독하기 { q, cadence, format, replace? }. replace: 한도가 찼을 때 그만둘 내 구독 (같은 트랜잭션에서 바꾼다) */
export class SubscribeInput extends BaseRequest {
  private constructor(
    readonly q: string,
    readonly cadence: 'daily' | 'weekly',
    readonly format: (typeof SUBSCRIPTION_FORMAT)[number],
    readonly replace: string | null,
  ) {
    super();
  }

  /** 값 목록 중 하나 (아니면 틀린 칸으로 모인다). 구독 · 수집 입력이 함께 쓴다 */
  static pick<T extends string>(f: RequestFields, name: string, list: readonly T[]): T {
    const value = f.text(name, 40);
    if (!list.includes(value as T)) f.reject(name, `${list.join(' · ')} 중 하나예요`);
    return value as T;
  }

  static from(raw: unknown): SubscribeInput {
    return BaseRequest.read(raw, (f) => {
      const q = f
        .text('q', SearchInput.Q_MAX * 2)
        .replace(/\s+/g, ' ')
        .trim();
      if (q.length === 0) f.reject('q', '질문을 넣어 주세요');
      else if (q.length > SearchInput.Q_MAX) f.reject('q', `${SearchInput.Q_MAX}자 이하여야 해요`);
      const cadence = SubscribeInput.pick(f, 'cadence', CADENCES);
      const format = SubscribeInput.pick(f, 'format', SUBSCRIPTION_FORMAT);
      const replace = f.optionalText('replace', 36) === null ? null : f.uuid('replace');
      return new SubscribeInput(q, cadence as 'daily' | 'weekly', format, replace);
    });
  }
}

/** 때 · 모양 바꾸기 { cadence, format, version } */
export class SubscriptionChangeInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly cadence: string,
    readonly format: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): SubscriptionChangeInput {
    return BaseRequest.read(
      { ...(raw as Record<string, unknown>), id },
      (f) =>
        new SubscriptionChangeInput(
          f.uuid('id'),
          SubscribeInput.pick(f, 'cadence', CADENCES),
          SubscribeInput.pick(f, 'format', SUBSCRIPTION_FORMAT),
          f.integer('version', 1, 2_000_000_000),
        ),
    );
  }
}

/** 구독 하나 */
export class SubscriptionIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): SubscriptionIdInput {
    return BaseRequest.read({ id }, (f) => new SubscriptionIdInput(f.uuid('id')));
  }
}

/** 해지 링크의 t (구독 id + 서명) */
export class UnsubscribeInput extends BaseRequest {
  private constructor(readonly token: string) {
    super();
  }

  static from(token: unknown): UnsubscribeInput {
    return BaseRequest.read({ t: token }, (f) => new UnsubscribeInput(f.text('t', 120)));
  }
}
