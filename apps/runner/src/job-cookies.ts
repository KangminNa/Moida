/** 브라우저가 돌려준 쿠키 하나 (Storage.getCookies). 값은 러너 안에서만 오가고 기록하지 않는다 */
export type BrowserCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  session?: boolean;
  sameSite?: string;
  priority?: string;
  sourceScheme?: string;
  sourcePort?: number;
  partitionKey?: unknown;
};

// 일의 컨텍스트에 넣을 쿠키 고르기 (2026-12-06 B5, docs/브라우저.md): 로그인된 프로필의 쿠키 가운데 그 일의 허용 출처에
// 실릴 것만. 다른 사이트의 로그인은 일의 컨텍스트에 없다 (원칙 8: 값은 러너 안에서만, AI · 기록 · DB에 가지 않는다).
// 출처가 https://blog.naver.com이면 blog.naver.com · .naver.com 쿠키, https://*.naver.com이면 naver.com 아래 쿠키 모두.
export class JobCookies {
  /** 허용 출처에 실릴 쿠키만 Storage.setCookies의 모양으로 */
  static pick(cookies: readonly BrowserCookie[], origins: readonly string[]): object[] {
    const hosts = origins.map(JobCookies.hostOf).filter((h) => h !== null);
    return cookies
      .filter((c) => hosts.some((h) => JobCookies.reaches(c.domain, h)))
      .map(JobCookies.param);
  }

  /** 출처의 호스트 (와일드카드면 앞의 *.을 떼고 wild) */
  static hostOf(origin: string): { host: string; wild: boolean } | null {
    const match = /^https?:\/\/(\*\.)?([^/:]+)/i.exec(origin.trim());
    if (!match?.[2]) return null;
    return { host: match[2].toLowerCase(), wild: !!match[1] };
  }

  /** 그 도메인의 쿠키가 이 출처의 요청에 실리는가 */
  static reaches(domain: string, origin: { host: string; wild: boolean }): boolean {
    const d = domain.replace(/^\./, '').toLowerCase();
    if (!d) return false;
    const { host, wild } = origin;
    if (host === d || host.endsWith(`.${d}`)) return true;
    return wild && d.endsWith(`.${host}`);
  }

  private static param(c: BrowserCookie): object {
    return {
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      ...(c.sameSite ? { sameSite: c.sameSite } : {}),
      ...(c.session || c.expires === undefined || c.expires < 0 ? {} : { expires: c.expires }),
      ...(c.priority ? { priority: c.priority } : {}),
      ...(c.sourceScheme ? { sourceScheme: c.sourceScheme } : {}),
      ...(typeof c.sourcePort === 'number' ? { sourcePort: c.sourcePort } : {}),
      ...(c.partitionKey ? { partitionKey: c.partitionKey } : {}),
    };
  }
}
