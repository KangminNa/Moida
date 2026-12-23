import { BaseRequest, EmailAddress } from '../../platform';

/** POST /api/members/invites: { confirmed } (첫 초대면 지금까지의 세션이 팀에게 보인다는 확인) */
export class InviteInput extends BaseRequest {
  private constructor(readonly confirmed: boolean) {
    super();
  }

  static from(raw: unknown): InviteInput {
    return BaseRequest.read(raw ?? {}, (f) => new InviteInput(f.optionalBoolean('confirmed')));
  }
}

/** 초대나 팀원 하나 */
export class MemberIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): MemberIdInput {
    return BaseRequest.read({ id }, (f) => new MemberIdInput(f.uuid('id')));
  }
}

/** POST /api/join/:token: { email, password, displayName }. 이름의 길이 · 글자는 Owner가 본다 */
export class JoinInput extends BaseRequest {
  private constructor(
    readonly token: string,
    readonly email: string,
    readonly password: string,
    readonly displayName: string,
  ) {
    super();
  }

  static from(token: string, raw: unknown): JoinInput {
    return BaseRequest.read(raw, (f) => {
      const typed = f.text('email', 320);
      const email = EmailAddress.clean(typed);
      if (typed && !email) f.reject('email', '메일 주소 모양이 아니에요');
      return new JoinInput(token, email ?? '', f.text('password', 200), f.text('displayName', 200));
    });
  }
}
