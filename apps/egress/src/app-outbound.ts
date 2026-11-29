/** 서버에 묻는다: 이 앱의 이 호출 토큰이 살아 있으면 그 앱의 outbound 목록, 아니면 null. 시험은 바꿔 끼운다 */
export type AskServer = (appId: string, token: string) => Promise<readonly string[] | null>;

// 앱 함수의 나가는 규칙 (docs/앱함수.md 5장, 원칙 11). 함수 칸의 Deno는 프록시 주소에 앱 id와 이번 호출의 토큰을 실어
// (Proxy-Authorization: Basic base64(앱 id:토큰)) 나간다. 이 프록시는 그 토큰을 서버에 물어 그 앱이 moida.json의 outbound에
// 적은 정확한 호스트로만 터널을 연다. 인증이 없거나 틀리면 거절한다 (코드 러너 칸의 허용 목록 파일과는 따로 뜨는 프록시).
// 서버의 답은 짧게(CACHE_MS) 기억한다: 호출 하나가 같은 호스트에 여러 번 붙어도 서버를 한 번만 부르게. 토큰은 호출이 끝나면 곧 죽는다.
export class AppOutbound {
  static readonly CACHE_MS = 15_000;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  private readonly seen = new Map<string, { hosts: readonly string[] | null; until: number }>();

  constructor(
    private readonly ask: AskServer,
    private readonly now: () => number = Date.now,
  ) {}

  /** Proxy-Authorization 머리글 → [앱 id, 토큰]. 모양이 틀리면 null */
  static credentialOf(header: string | undefined): [string, string] | null {
    const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header?.trim() ?? '');
    if (!match?.[1]) return null;
    const plain = Buffer.from(match[1], 'base64').toString('utf8');
    const at = plain.indexOf(':');
    if (at < 0) return null;
    const app = plain.slice(0, at);
    let token = plain.slice(at + 1);
    try {
      token = decodeURIComponent(token);
    } catch {
      return null;
    }
    if (!AppOutbound.UUID.test(app) || !/^[A-Za-z0-9._-]{16,2048}$/.test(token)) return null;
    return [app, token];
  }

  /** 이 인증으로 이 호스트에 나가도 되는가 */
  async allows(host: string, authorization?: string): Promise<boolean> {
    const credential = AppOutbound.credentialOf(authorization);
    if (!credential) return false;
    const hosts = await this.hostsOf(credential[0], credential[1]);
    const name = host.toLowerCase().replace(/\.$/, '');
    return hosts?.includes(name) === true;
  }

  private async hostsOf(app: string, token: string): Promise<readonly string[] | null> {
    const key = `${app}:${token}`;
    const now = this.now();
    const kept = this.seen.get(key);
    if (kept && kept.until > now) return kept.hosts;
    let hosts: readonly string[] | null = null;
    try {
      hosts = await this.ask(app, token);
    } catch {
      hosts = null;
    }
    if (this.seen.size > 1000)
      for (const [k, v] of this.seen) if (v.until <= now) this.seen.delete(k);
    this.seen.set(key, { hosts, until: now + AppOutbound.CACHE_MS });
    return hosts;
  }
}
