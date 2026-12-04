import { BaseRequest, EmailAddress, type HttpRequest, NotFound } from '../../platform';

// 가입 · 로그인 입력 (docs/검색.md 13b). 비밀번호는 없다: 메일 → 6자리 코드 → 가입이자 로그인

/** 코드 보내기 { email } */
export class ReaderCodeInput extends BaseRequest {
  private constructor(readonly email: string) {
    super();
  }

  static from(raw: unknown): ReaderCodeInput {
    return BaseRequest.read(
      raw,
      (f) => new ReaderCodeInput(f.text('email', EmailAddress.MAX + 10)),
    );
  }
}

/** 코드 확인 { email, code, agree?: { terms, privacy } }. agree는 처음 가입할 때만 (본 약관 · 개인정보처리방침의 판) */
export class ReaderVerifyInput extends BaseRequest {
  private constructor(
    readonly email: string,
    readonly code: string,
    readonly agree: { terms: number; privacy: number } | null,
  ) {
    super();
  }

  static from(raw: unknown): ReaderVerifyInput {
    return BaseRequest.read(raw, (f) => {
      const email = f.text('email', EmailAddress.MAX + 10);
      const code = f.text('code', 10).trim();
      if (!/^\d{6}$/.test(code)) f.reject('code', '6자리 숫자예요');
      const given = (raw as Record<string, unknown> | null)?.agree;
      if (given === undefined || given === null) return new ReaderVerifyInput(email, code, null);
      const agree = f.nested('agree');
      return new ReaderVerifyInput(email, code, {
        terms: agree.integer('terms', 1, 1_000_000),
        privacy: agree.integer('privacy', 1, 1_000_000),
      });
    });
  }
}

/** 가입 요청이 온 곳: 기본 도메인의 공간 · 시도 제한의 열쇠(IP, 메모리에서만) · 출처(쓰기의 Origin과 견준다) */
export class ReaderPlace extends BaseRequest {
  private constructor(
    readonly spaceId: string,
    readonly ip: string,
  ) {
    super();
  }

  static from(req: HttpRequest): ReaderPlace {
    if (!req.siteSpaceId) throw new NotFound('없는 주소예요');
    return new ReaderPlace(req.siteSpaceId, req.ip ?? '');
  }

  /** 요청이 온 출처: 앞단 프록시의 X-Forwarded-Host(첫 값)나 Host */
  static originOf(req: HttpRequest): string {
    const raw = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '');
    return `${req.protocol}://${raw.split(',')[0]?.trim().toLowerCase() ?? ''}`;
  }
}
