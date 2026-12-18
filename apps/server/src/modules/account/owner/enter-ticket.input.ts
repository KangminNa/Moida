import { BaseRequest } from '../../platform';
import { ReturnPath } from './return-path.policy';

/** 앱 창이 여는 GET api/auth/enter?ticket=…&return=/admin?pc=… (돌아갈 곳은 이 사이트 안의 경로만, 없으면 /admin) */
export class EnterInput extends BaseRequest {
  private constructor(
    readonly ticket: string,
    readonly returnTo: string,
  ) {
    super();
  }

  static from(query: unknown): EnterInput {
    return BaseRequest.read(query, (f) => {
      const ticket = f.text('ticket', 100);
      const returnTo = ReturnPath.safe(f.optionalText('return', 300) ?? '/admin');
      if (returnTo === null) f.reject('return', '이 사이트 안의 경로(/로 시작)여야 해요');
      return new EnterInput(ticket, returnTo ?? '/admin');
    });
  }
}
