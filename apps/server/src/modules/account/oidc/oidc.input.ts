import { BaseRequest } from '../../platform';
import { asOAuth } from '../device/device.input';
import { OAuthError } from '../device/oauth-error';

/** OIDC 승인 요청 (GET /oidc/authorize, 쿼리) */
export class OidcAuthorizeInput extends BaseRequest {
  private constructor(
    readonly clientId: string,
    readonly redirectUri: string,
    readonly state: string | null,
    readonly nonce: string | null,
    readonly codeChallenge: string | null,
    /** 이 요청 그대로의 주소 (로그인 뒤 돌아올 곳) */
    readonly path: string,
    /** Moda 에이전트의 로그인 표 (W3f-0, 서버 브라우저가 붙인다). 사람의 승인에는 없다 */
    readonly agentTicket: string | null,
  ) {
    super();
  }

  static from(query: unknown, path: string): OidcAuthorizeInput {
    const read = asOAuth('invalid_request', () =>
      BaseRequest.read(query, (f) => ({
        responseType: f.text('response_type', 40),
        scope: f.text('scope', 1000),
        method: f.optionalText('code_challenge_method', 20),
        input: new OidcAuthorizeInput(
          f.text('client_id', 200),
          f.text('redirect_uri', 2000),
          f.optionalText('state', 1000),
          f.optionalText('nonce', 500),
          f.optionalText('code_challenge', 200),
          path,
          f.optionalText('agent_ticket', 100),
        ),
      })),
    );
    if (read.responseType !== 'code')
      throw new OAuthError('unsupported_response_type', 'response_type은 code만 받아요');
    if (!read.scope.split(' ').includes('openid'))
      throw new OAuthError('invalid_scope', 'scope에 openid가 있어야 해요');
    if (read.input.codeChallenge !== null && read.method !== 'S256')
      throw new OAuthError('invalid_request', 'code_challenge_method는 S256만 받아요');
    return read.input;
  }
}

/** OIDC 토큰 (POST /oidc/token, form). 클라이언트는 본문(client_secret_post)이나 Basic 머리글(client_secret_basic) */
export class OidcTokenInput extends BaseRequest {
  private constructor(
    readonly code: string,
    readonly redirectUri: string,
    readonly clientId: string | null,
    readonly clientSecret: string | null,
    readonly codeVerifier: string | null,
  ) {
    super();
  }

  static from(body: unknown, authorization: unknown): OidcTokenInput {
    const read = asOAuth('invalid_request', () =>
      BaseRequest.read(body, (f) => ({
        grantType: f.text('grant_type', 40),
        code: f.text('code', 200),
        redirectUri: f.text('redirect_uri', 2000),
        clientId: f.optionalText('client_id', 200),
        clientSecret: f.optionalText('client_secret', 200),
        verifier: f.optionalText('code_verifier', 200),
      })),
    );
    if (read.grantType !== 'authorization_code')
      throw new OAuthError('unsupported_grant_type', 'grant_type은 authorization_code만 받아요');
    const basic = OidcTokenInput.basic(authorization);
    return new OidcTokenInput(
      read.code,
      read.redirectUri,
      basic?.[0] ?? read.clientId,
      basic?.[1] ?? read.clientSecret,
      read.verifier,
    );
  }

  /** Basic 머리글의 아이디 · 비밀 (RFC 6749 2.3.1: 둘 다 form 인코딩) */
  private static basic(header: unknown): [string, string] | null {
    if (typeof header !== 'string' || !header.startsWith('Basic ')) return null;
    const plain = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
    const at = plain.indexOf(':');
    if (at < 0) return null;
    const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
    try {
      return [decode(plain.slice(0, at)), decode(plain.slice(at + 1))];
    } catch {
      return null;
    }
  }
}

/** 접근 토큰 (GET /oidc/userinfo의 Bearer 머리글). 없으면 401 */
export class OidcBearerInput extends BaseRequest {
  private constructor(readonly token: string) {
    super();
  }

  static from(authorization: unknown): OidcBearerInput {
    const token =
      typeof authorization === 'string' && authorization.startsWith('Bearer ')
        ? authorization.slice(7).trim()
        : '';
    if (!token || token.length > 4000)
      throw new OAuthError('invalid_token', '접근 토큰이 필요해요', 401);
    return new OidcBearerInput(token);
  }
}
