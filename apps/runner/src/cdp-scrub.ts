// 관문이 AI 쪽으로 내려 보내는 네트워크 사건에서 로그인 값을 가린다 (Moida 2 S3, docs/운영.md 8.3 · 원칙 8).
// 관문에 Chrome DevTools MCP가 붙으면(로그인된 탭의 콘솔 · 네트워크 보기) 요청 · 응답 머리글에 쿠키 · 인증 머리글이 실린다.
// 쿠키를 통째로 읽는 명령은 CdpFilter.SECRETS가 막고, 여기서는 사건 안의 그 머리글 값과 쿠키 목록을 가린다.
// 브라우저가 실제로 보내는 머리글은 그대로다 (보이는 글만 바꾼다). 페이지 스크립트가 읽는 값은 막지 못한다 (D5가 실제 방어)
export class HeaderScrub {
  /** 값을 가리는 머리글 (소문자) */
  static readonly HIDDEN: ReadonlySet<string> = new Set([
    'cookie',
    'set-cookie',
    'authorization',
    'proxy-authorization',
  ]);
  /** 가린 값 */
  static readonly MASK = '(가림)';
  /** 통째로 빼는 칸: 쿠키 목록 · 머리글 원문 */
  private static readonly DROPPED: ReadonlySet<string> = new Set([
    'associatedCookies',
    'blockedCookies',
    'exemptedCookies',
    'cookiePartitionKey',
    'headersText',
    'requestHeadersText',
  ]);

  /** 가릴 사건인가 (네트워크 사건만 본다) */
  static wants(method: string | undefined): boolean {
    return typeof method === 'string' && method.startsWith('Network.');
  }

  /** 사건의 글을 가린 글로. 가릴 것이 없으면 같은 글 */
  static scrub(raw: string): string {
    let changed = false;
    const walk = (value: unknown, key: string | null): unknown => {
      if (Array.isArray(value)) return value.map((v) => walk(v, null));
      if (value === null || typeof value !== 'object') return value;
      const headers = key !== null && /headers$/i.test(key);
      const out: Record<string, unknown> = {};
      for (const [name, inner] of Object.entries(value)) {
        if (HeaderScrub.DROPPED.has(name)) {
          changed = true;
          continue;
        }
        if (headers && HeaderScrub.HIDDEN.has(name.toLowerCase())) {
          changed = true;
          out[name] = HeaderScrub.MASK;
          continue;
        }
        out[name] = walk(inner, name);
      }
      return out;
    };
    const message = JSON.parse(raw) as Record<string, unknown>;
    const scrubbed = walk(message, null);
    return changed ? JSON.stringify(scrubbed) : raw;
  }
}
