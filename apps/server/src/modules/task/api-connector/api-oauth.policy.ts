import { RuleViolation } from '../../platform';
import { OAuthMetadata } from '../external-tool/oauth-metadata.policy';
import { SpecReader } from './spec-reader.policy';

// API 커넥터 정의서의 OAuth 로그인 (spec.auth.type "oauth", 2026-11-29, docs/MCP.md 9장). OAuth로만 열리는 API를 붙인다.
// 인증은 MCP 커넥터와 같은 한 층(OAuthLoginService)이 맡고, 정의서는 찾는 단서와 범위만 적는다:
//   { "type": "oauth" }: 서버가 기본 주소의 보호된 자원 정보(RFC 9728) → 로그인 서버 정보(RFC 8414 · OIDC)로 스스로 찾는다
//   { "type": "oauth", "issuer": "https://login.example.com" }: 로그인 서버 정보부터
//   { "type": "oauth", "authorize_url": …, "token_url": …, "client_auth": "basic" | "post" }: 정보 문서가 없는 서버만
// 공통: "scopes": [범위], "extra_params": { 일반 OAuth 매개변수 (EXTRA 목록) }.
// 클라이언트(client_id · client_secret)는 정의서에 없다: 동적 등록이 없는 로그인 서버면 관리자가 승인 뒤 커넥터 화면에서 넣는다.
// 토큰 · 비밀값은 에이전트 · 러너 · AI에 가지 않고, 부를 때 서버가 접근 토큰을 Authorization: Bearer로 싣는다
export class ApiOAuth {
  /** 로그인 주소에 더 실을 수 있는 일반 OAuth 매개변수 (값은 보이는 글자 200자) */
  static readonly EXTRA: readonly string[] = [
    'access_type',
    'prompt',
    'include_granted_scopes',
    'audience',
    'response_mode',
    'max_age',
    'ui_locales',
    'acr_values',
  ];
  /** 서버가 정하는 칸이라 정의서가 적지 못한다 (로그인의 안전을 지키는 값) */
  static readonly RESERVED: readonly string[] = [
    'client_id',
    'client_secret',
    'redirect_uri',
    'state',
    'code',
    'code_challenge',
    'code_challenge_method',
    'response_type',
    'scope',
    'resource',
    'nonce',
    'request',
    'request_uri',
  ];
  private static readonly SCOPES_MAX = 30;
  private static readonly VALUE = /^[\x20-\x7e]{1,200}$/;
  private static readonly CLIENT_AUTH: Readonly<Record<string, string>> = {
    basic: 'client_secret_basic',
    post: 'client_secret_post',
  };

  constructor(
    readonly issuer: string | null,
    readonly authorizeUrl: string | null,
    readonly tokenUrl: string | null,
    readonly scopes: readonly string[],
    readonly params: Readonly<Record<string, string>>,
    readonly clientAuth: string | null,
  ) {}

  /** 정의서의 auth (type oauth). 틀리면 자리를 붙인 RuleViolation */
  static from(auth: Record<string, unknown>, at: string): ApiOAuth {
    const url = (key: string) =>
      auth[key] === undefined ? null : ApiOAuth.https(auth[key], `${at}.${key}`);
    const issuer = url('issuer');
    const authorize = url('authorize_url');
    const token = url('token_url');
    if ((authorize === null) !== (token === null))
      throw new RuleViolation(`${at}: authorize_url과 token_url은 함께 적어요`);
    if (issuer !== null && authorize !== null)
      throw new RuleViolation(`${at}: issuer와 authorize_url · token_url은 하나만 적어요`);
    const clientAuth = auth.client_auth === undefined ? null : String(auth.client_auth);
    if (clientAuth !== null && !(clientAuth in ApiOAuth.CLIENT_AUTH))
      throw new RuleViolation(`${at}.client_auth: basic · post 중 하나예요`);
    if (clientAuth !== null && authorize === null)
      throw new RuleViolation(`${at}.client_auth: authorize_url · token_url을 적을 때만이에요`);
    return new ApiOAuth(
      issuer,
      authorize,
      token,
      ApiOAuth.scopesOf(auth.scopes, `${at}.scopes`),
      ApiOAuth.paramsOf(auth.extra_params, `${at}.extra_params`),
      clientAuth,
    );
  }

  /** 서버가 기본 주소에서 로그인 서버를 찾는가 (issuer도 주소도 적지 않음) */
  get discovers(): boolean {
    return this.issuer === null && this.authorizeUrl === null;
  }

  /** 요청할 범위 ("a b"). 없으면 null */
  get scope(): string | null {
    return this.scopes.length ? this.scopes.join(' ') : null;
  }

  /** 토큰 주소의 클라이언트 인증 이름 (OAuthClient, 정보 문서 없는 서버만) */
  get clientAuthMethod(): string | null {
    return this.clientAuth === null ? null : (ApiOAuth.CLIENT_AUTH[this.clientAuth] ?? null);
  }

  /** 카드에 보이는 로그인 서버 (호스트, 찾게 두었으면 null) */
  get host(): string | null {
    const url = this.issuer ?? this.authorizeUrl;
    return url ? new URL(url).host : null;
  }

  /**
   * 같은 로그인 서버인가 (아니면 새 버전에서 클라이언트 · 토큰을 지운다: 비밀값이 다른 서버로 가지 않게).
   * 서버가 찾게 둔 정의서는 기본 주소의 출처가 같아야 같다
   */
  sameServer(other: ApiOAuth | null, sameOrigin: boolean): boolean {
    return (
      other !== null &&
      other.issuer === this.issuer &&
      other.authorizeUrl === this.authorizeUrl &&
      other.tokenUrl === this.tokenUrl &&
      (!this.discovers || sameOrigin)
    );
  }

  json(): Record<string, unknown> {
    return {
      type: 'oauth',
      ...(this.issuer ? { issuer: this.issuer } : {}),
      ...(this.authorizeUrl ? { authorize_url: this.authorizeUrl } : {}),
      ...(this.tokenUrl ? { token_url: this.tokenUrl } : {}),
      ...(this.scopes.length ? { scopes: [...this.scopes] } : {}),
      ...(Object.keys(this.params).length ? { extra_params: { ...this.params } } : {}),
      ...(this.clientAuth ? { client_auth: this.clientAuth } : {}),
    };
  }

  private static https(value: unknown, at: string): string {
    try {
      return OAuthMetadata.https(value, at);
    } catch {
      throw new RuleViolation(`${at}: 계정 · # 없는 https 주소예요`);
    }
  }

  private static scopesOf(raw: unknown, at: string): readonly string[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > ApiOAuth.SCOPES_MAX)
      throw new RuleViolation(`${at}: 범위 ${ApiOAuth.SCOPES_MAX}개까지의 목록이에요`);
    const joined = OAuthMetadata.scopeOf(raw);
    const kept = joined ? joined.split(' ') : [];
    if (kept.length !== new Set(raw).size)
      throw new RuleViolation(`${at}: 빈칸 · 따옴표 없는 범위 이름이에요 (모두 1000자까지)`);
    return kept;
  }

  private static paramsOf(raw: unknown, at: string): Readonly<Record<string, string>> {
    if (raw === undefined) return {};
    const params = SpecReader.object(raw, at);
    const kept: Record<string, string> = {};
    for (const [key, value] of Object.entries(params)) {
      if (ApiOAuth.RESERVED.includes(key))
        throw new RuleViolation(`${at}.${key}: 서버가 정하는 칸이에요`);
      if (!ApiOAuth.EXTRA.includes(key))
        throw new RuleViolation(`${at}.${key}: 받는 칸은 ${ApiOAuth.EXTRA.join(' · ')}예요`);
      const text = typeof value === 'boolean' || typeof value === 'number' ? String(value) : value;
      if (typeof text !== 'string' || !ApiOAuth.VALUE.test(text))
        throw new RuleViolation(`${at}.${key}: 보이는 글자 200자까지예요`);
      kept[key] = text;
    }
    return kept;
  }
}
