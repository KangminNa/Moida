import type { Json } from './json';

/** ai_signin의 답: 주인이 붙여 넣은 코드(한 번만), 취소됐는가, 작업의 상태 */
export class SigninReply {
  constructor(
    readonly code: string | null,
    readonly cancelled: boolean,
    readonly status: string,
  ) {}

  static from(body: Json): SigninReply {
    return new SigninReply(body.optionalText('code'), body.flag('cancelled'), body.text('status'));
  }
}
