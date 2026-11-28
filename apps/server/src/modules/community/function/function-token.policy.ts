import type { SecretBox } from '../../platform';

/** 호출 토큰에 봉인한 것: 앱 · 공간 · 회원(없으면 앱 자신) · 함수 */
export interface FunctionClaims {
  appId: string;
  spaceId: string;
  memberId: string | null;
  fn: string;
}

// 앱 함수의 호출 토큰 (docs/앱함수.md 3장): 호출마다 하나, 그 호출의 시간 한도만큼만 산다. 서버 키로 봉인하고(SecretBox.pack)
// 용도는 앱마다 `app-fn:<앱 id>`라 다른 앱의 토큰으로 그 앱을 부를 수 없다. 모양은 `<앱 id>.<봉인한 값>`(base64url):
// 앱 id로 용도를 정해 푼다. 함수 칸 · 나가는 프록시(fn-egress)가 이 토큰을 실어 보내고, 서버는 푼 값만 믿는다.
export class FunctionToken {
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  constructor(private readonly box: SecretBox) {}

  static purposeOf(appId: string): string {
    return `app-fn:${appId}`;
  }

  /** 호출 하나의 토큰 (ttlSeconds: 그 호출의 시간 한도에 여유를 더한 것) */
  issue(claims: FunctionClaims, ttlSeconds: number, now: Date): string {
    const sealed = this.box.pack(
      FunctionToken.purposeOf(claims.appId),
      JSON.stringify({ s: claims.spaceId, m: claims.memberId, f: claims.fn }),
      ttlSeconds,
      now,
    );
    return `${claims.appId}.${sealed}`;
  }

  /** Authorization 머리글(Bearer)의 토큰을 푼다. 틀렸거나 만료면 null */
  read(header: unknown, now: Date): FunctionClaims | null {
    const raw = typeof header === 'string' ? /^Bearer (\S+)$/.exec(header.trim())?.[1] : undefined;
    if (!raw) return null;
    const dot = raw.indexOf('.');
    const appId = raw.slice(0, dot);
    if (dot < 0 || !FunctionToken.UUID.test(appId)) return null;
    const opened = this.box.unpack(FunctionToken.purposeOf(appId), raw.slice(dot + 1), now);
    if (opened === null) return null;
    try {
      const { s, m, f } = JSON.parse(opened) as { s?: unknown; m?: unknown; f?: unknown };
      if (typeof s !== 'string' || typeof f !== 'string') return null;
      return { appId, spaceId: s, memberId: typeof m === 'string' ? m : null, fn: f };
    } catch {
      return null;
    }
  }
}
