import { BaseRequest } from '../../platform';
import { ServiceAsk } from './service-ask.policy';

/** GET /api/services/find?q= */
export class FindConnectInput extends BaseRequest {
  private constructor(readonly ask: ServiceAsk) {
    super();
  }

  static from(raw: unknown): FindConnectInput {
    const q = BaseRequest.read(raw, (f) => f.text('q', ServiceAsk.MAX));
    return new FindConnectInput(ServiceAsk.read(q));
  }
}

/** 더할 것을 가리키는 법: 추천 목록의 key · 사본의 이름 · 주소 */
export const CONNECT_FROM = ['preset', 'list', 'address'] as const;
export type ConnectFrom = (typeof CONNECT_FROM)[number];

/** POST /api/services { requestId, from, id }. 이름과 설명은 받지 않는다: 서버가 아는 자료에서 다시 읽는다 */
export class AddConnectInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly from: ConnectFrom,
    readonly id: string,
  ) {
    super();
  }

  static from(raw: unknown): AddConnectInput {
    return BaseRequest.read(raw, (f) => {
      const from = f.text('from', 10);
      const known = CONNECT_FROM.find((c) => c === from);
      if (!known) f.reject('from', `${CONNECT_FROM.join(' · ')} 중 하나여야 해요`);
      return new AddConnectInput(f.requestId(), known ?? 'preset', f.text('id', 500));
    });
  }
}
