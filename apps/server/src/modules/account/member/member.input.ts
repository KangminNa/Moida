import { BaseRequest, EmailAddress, type HttpRequest, NotFound } from '../../platform';

// 가입 · 로그인 입력 (docs/작업장.md 12.1). 비밀번호는 없다: 메일 → 6자리 코드 → 가입이자 로그인

/** 코드 보내기 { email } */
export class MemberCodeInput extends BaseRequest {
  private constructor(readonly email: string) {
    super();
  }

  static from(raw: unknown): MemberCodeInput {
    return BaseRequest.read(
      raw,
      (f) => new MemberCodeInput(f.text('email', EmailAddress.MAX + 10)),
    );
  }
}

/** 코드 확인 { email, code, agree?: { terms, privacy } }. agree는 처음 가입할 때만 (본 약관 · 개인정보처리방침의 판) */
export class MemberVerifyInput extends BaseRequest {
  private constructor(
    readonly email: string,
    readonly code: string,
    readonly agree: { terms: number; privacy: number } | null,
  ) {
    super();
  }

  static from(raw: unknown): MemberVerifyInput {
    return BaseRequest.read(raw, (f) => {
      const email = f.text('email', EmailAddress.MAX + 10);
      const code = f.text('code', 10).trim();
      if (!/^\d{6}$/.test(code)) f.reject('code', '6자리 숫자예요');
      const given = (raw as Record<string, unknown> | null)?.agree;
      if (given === undefined || given === null) return new MemberVerifyInput(email, code, null);
      const agree = f.nested('agree');
      return new MemberVerifyInput(email, code, {
        terms: agree.integer('terms', 1, 1_000_000),
        privacy: agree.integer('privacy', 1, 1_000_000),
      });
    });
  }
}

/** 가입 요청이 온 곳: 기본 도메인의 공간 · 시도 제한의 열쇠(IP, 메모리에서만) */
export class MemberPlace extends BaseRequest {
  private constructor(
    readonly spaceId: string,
    readonly ip: string,
  ) {
    super();
  }

  static from(req: HttpRequest): MemberPlace {
    if (!req.siteSpaceId) throw new NotFound('없는 주소예요');
    return new MemberPlace(req.siteSpaceId, req.ip ?? '');
  }
}
