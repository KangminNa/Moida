/** 테스트에서 요청하는 사람: 쿠키 묶음. 방문자는 쿠키가 없다 */
export class TestUser {
  static readonly visitor = new TestUser({});

  constructor(readonly cookies: Readonly<Record<string, string>>) {}

  with(more: Readonly<Record<string, string>>): TestUser {
    return new TestUser({ ...this.cookies, ...more });
  }

  get header(): string {
    return Object.entries(this.cookies)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('; ');
  }
}

/** 응답 하나: 상태 코드, 본문, 머리글 (쿠키, 다른 주소로 보내기) */
export class ApiResult {
  constructor(
    readonly status: number,
    readonly text: string,
    private readonly headers: Headers,
  ) {}

  /** 본문을 JSON으로 (테스트에서 값을 꺼내 비교할 때) */
  json(): Record<string, unknown> {
    return JSON.parse(this.text) as Record<string, unknown>;
  }

  get location(): string | null {
    return this.headers.get('location');
  }

  header(name: string): string | null {
    return this.headers.get(name);
  }

  /** 서버가 새로 준 쿠키 (지운 쿠키는 빈 문자열) */
  /** Set-Cookie 줄 그대로 (Secure · Path 같은 속성을 볼 때) */
  setCookies(): string[] {
    return this.headers.getSetCookie();
  }

  cookies(): Record<string, string> {
    const found: Record<string, string> = {};
    for (const line of this.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const at = (pair ?? '').indexOf('=');
      if (at > 0) found[(pair ?? '').slice(0, at)] = decodeURIComponent((pair ?? '').slice(at + 1));
    }
    return found;
  }
}
