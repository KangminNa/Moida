import { RuleViolation } from '../../platform';
import type { OAuthServer } from './oauth-metadata.policy';

// 관리자가 미리 등록한 OAuth 클라이언트 (2026-11-29, docs/MCP.md 8장). 동적 등록(RFC 7591)이 없는 로그인 서버는
// 관리자가 그 서비스의 개발자 화면에서 만든 client_id · client_secret을 커넥터 화면에 넣는다 (서버가 등록이 없음을 알아낸 때만 묻는다).
// client_secret은 서버 키로 잠가 두고(SecretBox) 토큰 주소로 보낼 때만 푼다. 어느 화면 · AI · 로그에도 나가지 않는다.
// 토큰 주소의 클라이언트 인증 (RFC 6749 2.3.1 · RFC 8414): 비밀값이 있으면 로그인 서버가 받는 것 가운데
// client_secret_basic(머리글) → client_secret_post(본문), 없으면 none(공개 클라이언트, PKCE만)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. OAuth 로그인 Service가 쓴다
export class OAuthClient {
  static readonly NONE = 'none';
  static readonly BASIC = 'client_secret_basic';
  static readonly POST = 'client_secret_post';
  private static readonly ID = /^[\x21-\x7e]{1,500}$/;
  private static readonly SECRET = /^[\x21-\x7e]{1,2000}$/;

  /** 넣은 client_id (한 줄 · 보이는 글자 500자) */
  static idOf(value: string): string {
    const id = value.trim();
    if (!OAuthClient.ID.test(id))
      throw new RuleViolation('client_id는 빈칸 없는 글자 500자까지예요');
    return id;
  }

  /** 넣은 client_secret (한 줄 · 보이는 글자 2000자) */
  static secretOf(value: string): string {
    const secret = value.trim();
    if (!OAuthClient.SECRET.test(secret))
      throw new RuleViolation('client_secret은 빈칸 없는 글자 2000자까지예요');
    return secret;
  }

  /** 관리자의 클라이언트를 로그인 서버에 얹는다: client_id · 돌아올 주소 · 토큰 주소의 인증 */
  static apply(
    server: OAuthServer,
    clientId: string,
    hasSecret: boolean,
    redirectUri: string,
  ): OAuthServer {
    return {
      ...server,
      client_id: clientId,
      redirect_uri: redirectUri,
      token_auth: OAuthClient.method(server.auth_methods, hasSecret),
    };
  }

  /** 토큰 주소의 인증 고르기. 로그인 서버가 받는 방법을 모르면 RFC 8414의 기본(client_secret_basic) */
  static method(methods: readonly string[] | null, hasSecret: boolean): string {
    const supported = methods && methods.length > 0 ? methods : [OAuthClient.BASIC];
    if (!hasSecret) {
      if (methods && methods.length > 0 && !methods.includes(OAuthClient.NONE))
        throw new RuleViolation(
          '이 로그인 서버는 client_secret이 있어야 해요. 클라이언트에 넣어요',
        );
      return OAuthClient.NONE;
    }
    const found = [OAuthClient.BASIC, OAuthClient.POST].find((m) => supported.includes(m));
    if (!found)
      throw new RuleViolation(
        `이 로그인 서버의 클라이언트 인증(${supported.join(' · ')})을 지원하지 않아요`,
      );
    return found;
  }

  /**
   * 토큰 주소로 보낼 폼과 머리글. basic은 Authorization: Basic(이름 · 비밀값을 폼 인코딩해 이은 것, RFC 6749 2.3.1)이고
   * 본문의 client_id를 뺀다 (두 가지 인증을 함께 보내지 않게). post는 본문에 client_secret을 더한다
   */
  static request(
    server: OAuthServer,
    form: URLSearchParams,
    secret: string | null,
  ): { form: URLSearchParams; headers: Record<string, string> } {
    const method = server.token_auth ?? OAuthClient.NONE;
    if (method === OAuthClient.NONE) return { form, headers: {} };
    if (secret === null || !server.client_id)
      throw new RuleViolation('client_secret이 없어요. 커넥터 화면의 클라이언트에 다시 넣어요');
    const sent = new URLSearchParams(form);
    if (method === OAuthClient.POST) {
      sent.set('client_secret', secret);
      return { form: sent, headers: {} };
    }
    sent.delete('client_id');
    const encode = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');
    const basic = Buffer.from(`${encode(server.client_id)}:${encode(secret)}`).toString('base64');
    return { form: sent, headers: { authorization: `Basic ${basic}` } };
  }
}
