import { BaseRequest } from '../../platform';

/** 토큰 넣기 · 지우기 (PUT api/penpot-settings). 처음이면 version은 null */
export class PenpotTokenInput extends BaseRequest {
  private constructor(
    readonly token: string | null,
    readonly version: number | null,
  ) {
    super();
  }

  static from(body: unknown): PenpotTokenInput {
    return BaseRequest.read(body, (f) => {
      const token = f.optionalText('token', 2000);
      return new PenpotTokenInput(
        token === '' ? null : token,
        f.optionalInteger('version', 1, 2_147_483_647),
      );
    });
  }
}

/** Penpot 팀의 사람 하나 (Penpot 사람 칸, 2026-12-09): 메일 주소 · 역할 viewer | editor */
export class PenpotPersonInput extends BaseRequest {
  static readonly ROLES = ['viewer', 'editor'] as const;
  private static readonly EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  private constructor(
    readonly email: string,
    readonly role: (typeof PenpotPersonInput.ROLES)[number],
  ) {
    super();
  }

  static from(body: unknown): PenpotPersonInput {
    return BaseRequest.read(body, (f) => {
      const email = PenpotPersonInput.email(f.text('email', 254), (p) => f.reject('email', p));
      const role = f.text('role', 10);
      if (!(PenpotPersonInput.ROLES as readonly string[]).includes(role))
        f.reject('role', 'viewer나 editor여야 해요');
      return new PenpotPersonInput(email, role === 'editor' ? 'editor' : 'viewer');
    });
  }

  /** 빼기의 ?email= */
  static emailOf(raw: unknown): string {
    return BaseRequest.read({ email: raw }, (f) =>
      PenpotPersonInput.email(f.text('email', 254), (p) => f.reject('email', p)),
    );
  }

  private static email(value: string, reject: (problem: string) => void): string {
    if (value && !PenpotPersonInput.EMAIL.test(value)) reject('메일 주소 형식이어야 해요');
    return value.trim().toLowerCase();
  }
}
