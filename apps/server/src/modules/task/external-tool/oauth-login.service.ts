import {
  type Actor,
  BaseService,
  type Database,
  DomainError,
  type HostGate,
  NotFound,
  RuleViolation,
  type SealedSecret,
  type SecretBox,
  type Sql,
  type VersionInput,
} from '../../platform';
import type { OAuthCallbackInput, OAuthClientInput } from './external-tool.input';
import { OAuthStartView } from './external-tool.view';
import type { OAuthGateway } from './oauth.gateway';
import { OAuthClient } from './oauth-client.policy';
import { OAuthGrant, OAuthStop } from './oauth-grant.policy';
import type { LoginStore, OAuthLogin } from './oauth-login';
import { OAuthMetadata, type OAuthServer } from './oauth-metadata.policy';

/** 로그인 칸을 가진 어느 커넥터든 (MCP 커넥터 · API 커넥터: 표 인터페이스가 달라 행 타입은 묻지 않는다) */
// biome-ignore lint/suspicious/noExplicitAny: 두 표의 로그인이 같은 흐름을 쓴다 (행 타입은 OAuthLogin 안에서만 쓴다)
type AnyLogin = OAuthLogin<any, any>;

// 커넥터의 OAuth 로그인 (C1 · 2026-11-29, docs/MCP.md 8 · 9장). MCP 커넥터와 API 커넥터가 같은 흐름을 쓴다.
// 바깥 호출 패턴: 짧은 트랜잭션 · 트랜잭션 밖에서 로그인 서버 · 짧은 트랜잭션.
//   클라이언트(관리자): 미리 등록한 client_id · client_secret을 넣는다 (동적 등록이 없는 로그인 서버)
//   시작(관리자): 로그인 서버 찾기 · 클라이언트 얹기(넣은 것, 없으면 동적 등록)(밖) → 찾은 값과 state · 검증값을 싼 값을 적는다(안)
//   돌아옴(관리자의 브라우저): state를 맞춰 보고 한 번 꺼낸다(안) → 승인 코드를 토큰으로(밖) → 잠가 적는다(안)
//   갱신(에이전트): 때가 된 로그인을 읽고(잠그지 않음) → 갱신(밖) → 그사이 토큰이 바뀌지 않았으면 적는다(안, 잠금)
// 마감 작업은 에이전트 안에서 이름마다 하나씩 돈다 (OutboxWorker.runDue): 같은 갱신 토큰을 두 번 쓰지 않는다.
// 로그인 칸은 버전 없이 적는다 (LoginStore.saveLogin). 토큰 · 검증값 · 승인 코드 · client_secret은 로그 · 이벤트 · View에 싣지 않는다
export abstract class OAuthLoginService<L extends AnyLogin> extends BaseService {
  /** 한 차례에 갱신하는 로그인 수 (남은 것은 바로 다음 차례에) */
  private static readonly BATCH = 20;
  /** 돌아올 주소의 경로 (사이트 주소 뒤, 웹이 서버로 넘긴다) */
  protected abstract readonly callbackPath: string;

  constructor(
    db: Database,
    protected readonly box: SecretBox,
    protected readonly gateway: OAuthGateway,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  /** 이 커넥터 표의 로그인 칸 */
  protected abstract store(tx: Sql): LoginStore<L>;

  /** ①② 로그인 서버 찾기 (클라이언트는 아직 얹지 않는다) */
  protected abstract findServer(login: L, redirectUri: string): Promise<OAuthServer>;

  /** 로그인을 시작할 수 있는 커넥터인가 (제안 중인 API 커넥터는 아니다) */
  protected assertStartable(_login: L): void {}

  /** 로그인 주소에 더 보낼 값 (API 커넥터 정의서의 extra_params, MCP 커넥터는 로그인 서버마다의 값) */
  protected extraParams(_login: L, _server: OAuthServer): Readonly<Record<string, string>> {
    return {};
  }

  /** 관리자의 "로그인": 로그인 서버를 찾고(처음이면 등록하고) 브라우저가 열 로그인 주소를 돌려준다 */
  async start(actor: Actor, req: VersionInput): Promise<OAuthStartView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const found = await this.store(this.db.sql).login(spaceId, req.id, false);
    if (!found) throw new NotFound('MCP를 찾지 못했어요');
    found.assertVersion(req.version);
    found.assertOAuth();
    this.assertStartable(found);
    const server = await this.discover(found, await this.redirectUri());
    const { state, verifier } = OAuthGrant.begin(found.id);
    const pending = this.box.pack(
      found.purpose(),
      OAuthGrant.pending(state, verifier),
      OAuthGrant.LOGIN_SECONDS,
    );
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(spaceId, req.id, true);
      if (!login) throw new NotFound('MCP를 찾지 못했어요');
      login.begin(found.url, server, pending);
      await store.saveLogin(login);
    });
    const extra = this.extraParams(found, server);
    return new OAuthStartView(
      OAuthGrant.authorizeUrl(server, state, verifier, found.resource, extra),
    );
  }

  /** 관리자: 미리 등록한 클라이언트를 넣거나 지운다. client_secret은 여기서 잠그고 다시 내보내지 않는다 */
  async setClient(actor: Actor, req: OAuthClientInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const sealed: SealedSecret | null | undefined =
      typeof req.clientSecret === 'string' ? this.box.seal(req.clientSecret) : req.clientSecret;
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(spaceId, req.id, true);
      if (!login) throw new NotFound('MCP를 찾지 못했어요');
      login.assertVersion(req.version);
      login.setClient(req.clientId, sealed);
      await store.saveLogin(login);
    });
  }

  /**
   * 로그인 서버가 돌려보낸 곳 (관리자의 브라우저). 연결한 커넥터 id를 돌려준다.
   * 맞지 않는 state · 취소 · 토큰을 받지 못함은 OAuthStop으로 (화면으로 돌려보낸다). state는 맞으면 한 번 쓰고 지운다
   */
  async finish(actor: Actor, req: OAuthCallbackInput): Promise<string> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const id = OAuthGrant.toolOf(req.state);
    if (!id) throw new OAuthStop(OAuthStop.STATE, '로그인 확인값이 맞지 않아요');
    const now = new Date();
    const taken = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(spaceId, id, true);
      if (!login) throw new OAuthStop(OAuthStop.STATE, '지운 MCP예요');
      const found = login.take(this.box, req.state, now);
      await store.saveLogin(login);
      return { login, ...found };
    });
    try {
      await this.connect(spaceId, id, req, taken, now);
    } catch (error) {
      if (error instanceof DomainError) await this.noteFailure(spaceId, id, error);
      throw error;
    }
    return id;
  }

  /** 맞는 state 뒤: 승인 코드를 토큰으로 바꿔(밖) 잠가 적는다(안) */
  private async connect(
    spaceId: string,
    id: string,
    req: OAuthCallbackInput,
    taken: { login: L; verifier: string; server: OAuthServer },
    now: Date,
  ): Promise<void> {
    const { login: before, verifier, server } = taken;
    if (req.code === null)
      throw new OAuthStop(OAuthStop.DENIED, '로그인 서버에서 로그인을 끝내지 않았어요');
    OAuthGrant.assertIssuer(server, req.iss);
    const form = OAuthGrant.codeForm(server, req.code, verifier, before.resource);
    const answer = await this.tokenCall(server, form, before);
    const tokens = OAuthGrant.tokens(answer, null, now);
    const sealed = this.box.seal(tokens.bundle);
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(spaceId, id, true);
      if (!login) throw new OAuthStop(OAuthStop.CHANGED, '로그인하는 사이 MCP를 지웠어요');
      login.connect(before.url, sealed, tokens.expiresAt, tokens.refreshAt, new Date());
      await store.saveLogin(login);
    });
  }

  /** 돌아온 뒤 실패한 까닭을 커넥터에 남긴다 (화면의 "로그인 실패"). 주소에는 짧은 까닭만 간다 */
  private async noteFailure(spaceId: string, id: string, error: DomainError): Promise<void> {
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(spaceId, id, true);
      if (!login) return;
      login.failed(error);
      await store.saveLogin(login);
    });
  }

  /** 때가 된 로그인을 갱신한다 (갱신 마감 작업). 다음에 다시 볼 때 (한 묶음을 꽉 채웠으면 지금) */
  async refreshDue(actor: Actor, now: Date): Promise<Date | null> {
    actor.assertOwnerOrSystem();
    const store = this.store(this.db.sql);
    const due = await store.refreshDue(now, OAuthLoginService.BATCH);
    for (const login of due) await this.refresh(login, now);
    return due.length === OAuthLoginService.BATCH ? now : store.nextRefresh();
  }

  /**
   * 로그인 하나를 갱신한다. 로그인 서버가 거절한 것(RuleViolation: invalid_grant · 갱신 토큰 없음 · 막힌 주소)은 "로그인 필요",
   * 답하지 못한 것(ExternalFailure)은 잠시 뒤 다시. 실패는 화면이 다시 읽게 알린다 (LoginStore.noteFailed)
   */
  private async refresh(before: L, now: Date): Promise<void> {
    const renewed = await this.renew(before, now).catch((error: unknown) => {
      if (error instanceof DomainError) return error;
      throw error;
    });
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const login = await store.login(before.spaceId, before.id, true);
      if (!login) return;
      const failed = renewed instanceof DomainError;
      const changed = failed
        ? login.refreshFailed(before, renewed, renewed instanceof RuleViolation, now)
        : login.refreshed(before, renewed.sealed, renewed.expiresAt, renewed.refreshAt);
      if (!changed) return;
      await store.saveLogin(login);
      if (failed) await store.noteFailed(login);
    });
  }

  /** 갱신 토큰으로 새 토큰을 받아 잠근다 (트랜잭션 밖). 새 갱신 토큰이 없으면 쓰던 것을 둔다 */
  private async renew(
    login: L,
    now: Date,
  ): Promise<{ sealed: SealedSecret; expiresAt: Date | null; refreshAt: Date | null }> {
    const refresh = login.refreshToken(this.box);
    const server = login.server;
    if (refresh === null || server === null)
      throw new RuleViolation('갱신 토큰이 없어 다시 로그인해야 해요');
    const form = OAuthGrant.refreshForm(server, refresh, login.resource);
    const tokens = OAuthGrant.tokens(await this.tokenCall(server, form, login), refresh, now);
    const { expiresAt, refreshAt } = tokens;
    return { sealed: this.box.seal(tokens.bundle), expiresAt, refreshAt };
  }

  /** 토큰 주소로 보낸다: 클라이언트 인증(basic · post · none)은 OAuthClient가 붙인다 */
  private tokenCall(server: OAuthServer, form: URLSearchParams, login: L) {
    const sent = OAuthClient.request(server, form, login.clientSecret(this.box));
    return this.gateway.postForm(new URL(server.token_endpoint), sent.form, sent.headers);
  }

  /** 로그인 서버를 찾고 클라이언트를 얹는다: 관리자가 넣은 것 → 앞에 등록한 것 → 동적 등록(③) */
  private async discover(login: L, redirectUri: string): Promise<OAuthServer> {
    const server = await this.findServer(login, redirectUri);
    if (login.clientId)
      return OAuthClient.apply(server, login.clientId, login.hasClientSecret, redirectUri);
    if (server.client_id) return server;
    const answer = await this.gateway.postJson(
      OAuthMetadata.registrationUrl(server),
      OAuthMetadata.registration(server, redirectUri),
    );
    return OAuthMetadata.registered(server, answer, redirectUri);
  }

  /** 돌아올 주소: 사이트 주소(설정의 블로그 정보) 아래 callbackPath. 화면에도 보여 관리자가 그 서비스에 등록한다 */
  async redirectUri(): Promise<string> {
    const origin = await this.gate.siteOrigin();
    if (!origin) throw new RuleViolation('사이트 주소부터 정해 주세요 (설정의 블로그 정보)');
    return `${origin}${this.callbackPath}`;
  }
}
