import { RuleViolation, SealedSecret, type SecretBox, TableEntity } from '../../platform';
import type { ExternalToolRow } from '../task.tables';
import { OAuthGrant, OAuthStop } from './oauth-grant.policy';
import { OAuthMetadata, type OAuthServer } from './oauth-metadata.policy';

/** 로그인 칸 (external_tools · api_connectors가 같은 이름 · 같은 뜻으로 가진다, C1 · 2026-11-29) */
export type LoginColumns = Pick<
  ExternalToolRow,
  | 'id'
  | 'space_id'
  | 'version'
  | 'auth'
  | 'oauth'
  | 'oauth_pending'
  | 'token'
  | 'token_nonce'
  | 'token_expires_at'
  | 'token_refresh_at'
  | 'oauth_error'
  | 'oauth_client_id'
  | 'oauth_client_secret'
  | 'oauth_client_nonce'
>;

/** 로그인 칸을 가진 표의 저장소가 OAuth 로그인 Service에 주는 것 (OAuthLoginService가 부른다) */
export interface LoginStore<L> {
  /** lock이면 줄을 잠근다. 없으면 null */
  login(spaceId: string, id: string, lock: boolean): Promise<L | null>;
  /** 로그인 칸만 버전 없이 적고, 다시 볼 때가 바뀌면 갱신 작업을 깨운다 */
  saveLogin(login: L): Promise<void>;
  /** 다시 볼 때가 된 로그인 (모든 공간, 이른 것부터) */
  refreshDue(now: Date, limit: number): Promise<readonly L[]>;
  /** 아직 때가 안 된 것 가운데 가장 이른 다시 볼 때 */
  nextRefresh(): Promise<Date | null>;
  /** 갱신이 실패해 로그인이 바뀌었다는 알림 (화면이 다시 읽는다) */
  noteFailed(login: L): Promise<void>;
}

// 커넥터 하나의 OAuth 로그인 (C1, 표 한 줄의 로그인 칸: oauth · oauth_pending · token* · oauth_error · oauth_client_*).
// 커넥터 엔티티와 같은 줄이지만 관리자의 고치기와 겨루지 않게 버전 없이 따로 적는다 (LoginStore.saveLogin).
//   시작: 찾은 로그인 서버와 state · 검증값을 싼 값(10분) → 돌아옴: state를 맞춰 보고 한 번 꺼냄 → 연결: 토큰을 잠금
//   → 갱신(에이전트): 새 토큰 · 잠깐 실패면 다시 · 거절이나 끝남이면 토큰을 지워 "로그인 필요"
// 갱신하는 사이 다른 쪽(다시 로그인 · 주소 바꿈 · 다른 갱신)이 토큰을 바꿨으면 늦게 온 결과는 버린다 (잠근 토큰의 nonce로 본다).
// 하위 클래스: MCP 커넥터(ConnectorLogin, 자원 = MCP 주소) · API 커넥터(ApiLogin, 자원 없음)
export abstract class OAuthLogin<
  R extends LoginColumns,
  N extends Partial<R> & { id: string },
> extends TableEntity<R, N> {
  static readonly OAUTH = 'oauth';

  /** 로그인이 묶인 주소 (MCP 주소 · API 기본 주소): 로그인하는 사이 바뀌면 멈춘다 */
  abstract get url(): string;
  /** 토큰을 쓸 자원 (RFC 8707 resource). 없으면 null */
  abstract get resource(): string | null;
  /** 기다리는 로그인을 쌀 용도의 앞부분 (SecretBox.pack) */
  protected abstract get purposePrefix(): string;

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 시작할 때 찾은 로그인 서버 · 등록한(넣은) 클라이언트. 아직 없으면 null */
  get server(): OAuthServer | null {
    return OAuthMetadata.stored(this.row.oauth);
  }

  /** 관리자가 넣은 client_id. 없으면 null (동적 등록) */
  get clientId(): string | null {
    return this.row.oauth_client_id;
  }

  /** 관리자가 넣은 client_secret이 있는가 */
  get hasClientSecret(): boolean {
    return this.row.oauth_client_secret !== null;
  }

  /** OAuth 로그인 커넥터여야 한다 (로그인 서버를 찾기 전에) */
  assertOAuth(): void {
    if (this.row.auth !== OAuthLogin.OAUTH)
      throw new RuleViolation('OAuth 로그인 커넥터가 아니에요. 로그인 방식을 먼저 바꿔요');
  }

  /**
   * 관리자가 클라이언트를 넣거나 지운다. client_id가 바뀌면 앞 클라이언트로 받은 로그인(토큰 · 등록 · 기다리는 로그인)을 지운다.
   * secret: 새 비밀값(잠근 것) · null(지움) · undefined(그대로). client_id를 지우면 비밀값도 지운다
   */
  setClient(clientId: string | null, secret: SealedSecret | null | undefined): void {
    this.assertOAuth();
    if (clientId === null && secret) throw new RuleViolation('client_id부터 넣어요');
    if (clientId !== this.row.oauth_client_id) this.forget();
    this.set('oauth_client_id', clientId);
    if (clientId === null || secret === null) {
      this.set('oauth_client_secret', null);
      this.set('oauth_client_nonce', null);
    } else if (secret) {
      this.set('oauth_client_secret', secret.ciphertext);
      this.set('oauth_client_nonce', secret.nonce);
    }
  }

  /** 잠근 client_secret을 푼다 (토큰 주소로 보낼 때만). 없으면 null */
  clientSecret(box: SecretBox): string | null {
    const { oauth_client_secret: secret, oauth_client_nonce: nonce } = this.row;
    return secret && nonce ? box.open(new SealedSecret(secret, nonce)) : null;
  }

  /**
   * 로그인을 시작한다: 찾은 로그인 서버를 적고 state · 검증값을 싼 값(pending)을 둔다. 기다리던 앞 로그인은 버린다.
   * url은 로그인 서버를 찾은 주소: 그사이 주소를 바꿨으면 멈춘다
   */
  begin(url: string, server: OAuthServer, pending: string): void {
    this.assertOAuth();
    if (this.url !== url)
      throw new RuleViolation('로그인 서버를 찾는 사이 주소가 바뀌었어요. 다시 해요');
    if (!server.client_id || !server.redirect_uri)
      throw new RuleViolation('로그인 서버에 등록하지 않았어요');
    this.set('oauth', server);
    this.set('oauth_pending', pending);
  }

  /** 기다리는 로그인을 쌀 용도 */
  purpose(): string {
    return OAuthGrant.purposeOf(this.id, this.purposePrefix);
  }

  /**
   * 돌아온 state를 맞춰 보고 검증값을 꺼낸다. 한 번만: 꺼내면 지운다.
   * 다른 state · 10분 지남 · 이미 씀 · 다른 커넥터에서 싼 값이면 OAuthStop(state)
   */
  take(box: SecretBox, state: string, now: Date): { verifier: string; server: OAuthServer } {
    const opened = box.unpack(this.purpose(), this.row.oauth_pending, now);
    const verifier = OAuthGrant.verifierOf(opened, state);
    const server = this.server;
    if (verifier === null || this.row.auth !== OAuthLogin.OAUTH || server === null)
      throw new OAuthStop(
        OAuthStop.STATE,
        '지났거나 이미 쓴 로그인이에요. 처음부터 다시 로그인해요',
      );
    this.set('oauth_pending', null);
    return { verifier, server };
  }

  /** 로그인이 끝났다: 토큰을 잠가 둔다. 그사이 주소 · 방식을 바꿨으면 버린다 */
  connect(
    url: string,
    sealed: SealedSecret,
    expiresAt: Date | null,
    refreshAt: Date | null,
    now: Date,
  ): void {
    if (this.row.auth !== OAuthLogin.OAUTH || this.url !== url)
      throw new OAuthStop(
        OAuthStop.CHANGED,
        '로그인하는 사이 커넥터가 바뀌었어요. 다시 로그인해요',
      );
    this.putToken(sealed, expiresAt, refreshAt);
    this.connected(now);
  }

  /** 연결한 뒤 표마다 더 할 일 (MCP 커넥터는 연결 확인을 다시 맡긴다) */
  protected connected(_now: Date): void {}

  /** 돌아온 뒤 로그인을 끝내지 못했다: 까닭만 남긴다 (쥐고 있던 토큰은 그대로) */
  failed(error: unknown): void {
    this.set('oauth_error', OAuthGrant.errorOf(error));
  }

  /** 잠근 갱신 토큰 (에이전트의 갱신에만). 없으면 null */
  refreshToken(box: SecretBox): string | null {
    const { token, token_nonce: nonce } = this.row;
    return token && nonce ? OAuthGrant.refreshOf(box.open(new SealedSecret(token, nonce))) : null;
  }

  /** 갱신한 토큰. before는 갱신을 시작할 때 읽은 줄. 그사이 토큰이 바뀌었으면 버린다. 적었으면 true */
  refreshed(
    before: this,
    sealed: SealedSecret,
    expiresAt: Date | null,
    refreshAt: Date | null,
  ): boolean {
    if (!this.sameToken(before)) return false;
    this.putToken(sealed, expiresAt, refreshAt);
    return true;
  }

  /**
   * 갱신하지 못했다. 로그인 서버가 거절했거나(final) 접근 토큰이 곧 끝나면 토큰을 지워 "로그인 필요"로 두고
   * (부를 때 싣지 않는다), 아니면 RETRY_MS 뒤(늦어도 끝나는 때) 다시 해 본다. 적었으면 true
   */
  refreshFailed(before: this, error: unknown, final: boolean, now: Date): boolean {
    if (!this.sameToken(before)) return false;
    const until = this.row.token_expires_at?.getTime() ?? null;
    if (final || until === null || until <= now.getTime() + OAuthGrant.HAND_MS) this.dropToken();
    else {
      const retry = Math.min(now.getTime() + OAuthGrant.RETRY_MS, until);
      this.set('token_refresh_at', new Date(retry));
    }
    this.set('oauth_error', OAuthGrant.errorOf(error));
    return true;
  }

  /** 로그인을 모두 지운다: 토큰 · 로그인 서버와 등록 · 기다리는 로그인 · 실패 까닭 (클라이언트는 그대로) */
  protected forget(): void {
    this.dropToken();
    this.set('oauth', {});
    this.set('oauth_pending', null);
    this.set('oauth_error', null);
  }

  private sameToken(before: this): boolean {
    const [mine, theirs] = [this.row.token_nonce, before.row.token_nonce];
    return this.row.auth === OAuthLogin.OAUTH && !!mine && !!theirs && mine.equals(theirs);
  }

  private dropToken(): void {
    this.set('token', null);
    this.set('token_nonce', null);
    this.set('token_expires_at', null);
    this.set('token_refresh_at', null);
  }

  private putToken(sealed: SealedSecret, expiresAt: Date | null, refreshAt: Date | null): void {
    this.set('token', sealed.ciphertext);
    this.set('token_nonce', sealed.nonce);
    this.set('token_expires_at', expiresAt);
    this.set('token_refresh_at', refreshAt);
    this.set('oauth_error', null);
  }

  /** 로그인 칸 하나를 적는다 (두 표가 같은 이름 · 같은 모양이라 여기서 한 번 맞춘다) */
  private set<K extends keyof LoginColumns>(column: K, value: LoginColumns[K]): void {
    this.put(column, value as R[K]);
  }
}
