import { createHash, timingSafeEqual } from 'node:crypto';
import type { SecretBox } from '../../platform';
import { OAuthError } from '../device/oauth-error';

// OIDC 클라이언트 (docs/작업장.md 13.7, W2c): 하나뿐이라 표가 없다. Penpot의 주소는 MOIDA_PENPOT_URL(compose가 같은 값을 쓴다),
// 비밀은 서버 키에서 만든다 (저장하지 않고 `pnpm run penpot secret`으로만 보여 Penpot의 .env에 넣는다).
// 돌아올 주소는 Penpot의 OIDC 콜백 하나만 받는다. Penpot 2.19부터 /api/auth/oidc/callback (2.4는 /api/auth/oauth/oidc/callback)
export class OidcClient {
  static readonly ID = 'penpot';
  private static readonly CALLBACK = '/api/auth/oidc/callback';

  constructor(
    private readonly box: SecretBox,
    /** Penpot의 바깥 주소 (출처). 없으면 OIDC를 쓰지 않는다 */
    readonly origin: string | null,
  ) {}

  static fromEnv(box: SecretBox, env: Readonly<Record<string, string | undefined>>): OidcClient {
    const raw = env.MOIDA_PENPOT_URL?.trim();
    if (!raw) return new OidcClient(box, null);
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error('MOIDA_PENPOT_URL은 http(s) 주소여야 해요');
    return new OidcClient(box, url.origin);
  }

  /** 돌아올 주소 (Penpot의 OIDC 콜백) */
  get redirectUri(): string | null {
    return this.origin ? `${this.origin}${OidcClient.CALLBACK}` : null;
  }

  /** 클라이언트 비밀 (서버 키가 같으면 늘 같다) */
  secret(): string {
    return this.box.derive('oidc-client:penpot').toString('base64url');
  }

  /** 승인 요청: 아는 클라이언트 · 그 돌아올 주소만. 틀리면 돌아가지 않고 여기서 멈춘다 (열린 리다이렉트 막기) */
  assertRequest(clientId: string, redirectUri: string): void {
    if (!this.origin) throw new OAuthError('unauthorized_client', 'Penpot 연결이 꺼져 있어요', 404);
    if (clientId !== OidcClient.ID || redirectUri !== this.redirectUri)
      throw new OAuthError('invalid_request', '모르는 클라이언트나 돌아올 주소예요');
  }

  /** 토큰 요청의 클라이언트 확인 (비밀은 같은 길이의 해시로 비교) */
  assertClient(clientId: string | null, secret: string | null): void {
    const digest = (s: string) => createHash('sha256').update(s).digest();
    const ok =
      this.origin !== null &&
      clientId === OidcClient.ID &&
      secret !== null &&
      timingSafeEqual(digest(secret), digest(this.secret()));
    if (!ok) throw new OAuthError('invalid_client', '클라이언트 확인에 실패했어요', 401);
  }
}
