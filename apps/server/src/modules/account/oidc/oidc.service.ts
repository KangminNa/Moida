import { Injectable, Logger } from '@nestjs/common';
import { type Actor, AgentLogins, BaseService, Database, SecretBox } from '../../platform';
import { OAuthError } from '../device/oauth-error';
import type { OidcAuthorizeInput, OidcTokenInput } from './oidc.input';
import { OidcQuery } from './oidc.query';
import { type OidcJwksView, OidcTokenView } from './oidc.view';
import { OidcClient } from './oidc-client.policy';
import { OidcCode } from './oidc-code';
import { OidcCodeRepository } from './oidc-code.repository';
import { OidcKey } from './oidc-key';
import { OidcKeyRepository } from './oidc-key.repository';

// OIDC 쓰기 (docs/작업장.md 13.7, W2c): 로그인한 관리자 · Moda 에이전트에게 코드를 주고, 코드를 ID 토큰 · 접근 토큰으로 바꾼다.
// 함께 일하는 사람은 Penpot 자체 계정으로 들어온다 (회원 없앰, 2026-12-09). 토큰은 서명한 것이라 표에 남지 않는다
@Injectable()
export class OidcService extends BaseService {
  static readonly TOKEN_SECONDS = 300;
  private readonly logger = new Logger('OIDC');

  constructor(
    db: Database,
    private readonly client: OidcClient,
    private readonly box: SecretBox,
    private readonly oidc: OidcQuery,
    private readonly agents: AgentLogins,
  ) {
    super(db);
  }

  /**
   * 승인 요청 → 갈 곳: 관리자 로그인이 없으면 로그인 화면, 아니면 코드와 함께 돌아갈 주소.
   * Moda의 로그인 표가 붙어 있으면 (W3f-0) 쿠키 대신 그 표로: 맞으면 그 공간의 Moda, 틀리거나 썼으면 access_denied
   */
  async authorize(actor: Actor, req: OidcAuthorizeInput): Promise<string> {
    this.client.assertRequest(req.clientId, req.redirectUri);
    const back = new URL(req.redirectUri);
    if (req.state !== null) back.searchParams.set('state', req.state);
    const agentSpace =
      req.agentTicket === null ? null : this.agents.take(req.agentTicket, new Date());
    const subject: [OidcCode['subject'][0], string] | null =
      req.agentTicket !== null
        ? agentSpace
          ? ['agent', agentSpace]
          : null
        : actor.kind === 'owner' && actor.id
          ? ['owner', actor.id]
          : null;
    if (!subject && req.agentTicket === null)
      return `/login?return=${encodeURIComponent(req.path)}`;
    const spaceId = !subject ? null : subject[0] === 'agent' ? subject[1] : actor.requireSpace();
    const issued = await this.transaction(async (tx) => {
      if (!subject || !spaceId) return null;
      const repo = new OidcCodeRepository(tx);
      const now = new Date();
      await repo.purge(new Date(now.getTime() - 86_400_000));
      const code = OidcCode.issue(
        {
          spaceId,
          clientId: req.clientId,
          redirectUri: req.redirectUri,
          nonce: req.nonce,
          codeChallenge: req.codeChallenge,
        },
        subject,
        now,
      );
      await repo.save(code);
      return code.code;
    });
    if (!issued) back.searchParams.set('error', 'access_denied');
    else back.searchParams.set('code', issued);
    back.searchParams.set('iss', await this.oidc.issuer(actor));
    return back.toString();
  }

  /**
   * 공개 키. 서명 키가 아직 없으면 먼저 만든다: Penpot은 시작 때 받은 키 목록을 캐시하므로
   * 빈 목록을 내면 뒤에 키가 생겨도 ID 토큰 서명 확인이 실패한다
   */
  async jwks(actor: Actor): Promise<OidcJwksView> {
    await this.transaction((tx) => this.signingKey(new OidcKeyRepository(tx), new Date()));
    return this.oidc.jwks(actor);
  }

  /** 코드 → 토큰. 클라이언트 · 코드 · 사람(탈퇴 · 메일 없음)이 하나라도 틀리면 OAuth 오류 */
  async token(actor: Actor, req: OidcTokenInput): Promise<OidcTokenView> {
    try {
      this.client.assertClient(req.clientId, req.clientSecret);
    } catch (e) {
      this.logger.warn(
        `토큰 교환 거절: 클라이언트 id · 비밀이 맞지 않아요 (서버 키가 바뀌었다면 Penpot의 비밀을 다시 만들어요) clientId=${req.clientId}`,
      );
      throw e;
    }
    const issuer = await this.oidc.issuer(actor);
    return this.transaction(async (tx) => {
      const codes = new OidcCodeRepository(tx);
      const code = await codes.lockByCode(req.code);
      if (!code) {
        this.log.warn('토큰 거절 invalid_grant: 코드가 없거나 이미 썼거나 만료됐어요');
        throw new OAuthError('invalid_grant', '승인 코드가 맞지 않거나, 이미 썼거나, 만료됐어요');
      }
      const now = new Date();
      code.redeem(OidcClient.ID, req.redirectUri, req.codeVerifier, now);
      await codes.save(code);
      const person = await OidcQuery.person(tx, code.subject);
      if (!person) {
        this.logger.warn(
          `토큰 교환 거절: 로그인 아이디가 메일이 아니거나 계정이 없어요 (${code.subject[0]})`,
        );
        throw new OAuthError('invalid_grant', '로그인할 수 없는 계정이에요');
      }
      const key = await this.signingKey(new OidcKeyRepository(tx), now);
      const iat = Math.floor(now.getTime() / 1000);
      const exp = iat + OidcService.TOKEN_SECONDS;
      const base = { iss: issuer, sub: person.sub, iat, exp };
      const idToken = key.sign(this.box, {
        ...base,
        aud: OidcClient.ID,
        ...(code.nonce ? { nonce: code.nonce } : {}),
        ...person.toJSON(),
      });
      const access = key.sign(this.box, { ...base, aud: issuer, typ: 'access', sid: code.spaceId });
      return new OidcTokenView(access, idToken, OidcService.TOKEN_SECONDS);
    });
  }

  /** 서명 키가 없으면 만든다. Penpot은 시작할 때 jwks를 읽으니 서버가 시작할 때와 jwks를 읽을 때 부른다 */
  async ensureSigningKey(): Promise<void> {
    await this.transaction(async (tx) => {
      await this.signingKey(new OidcKeyRepository(tx), new Date());
    });
  }

  /** 서버 키 교체: 서명 키를 지금 키로 다시 잠근다 (SecretRotation) */
  async resealKeys(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      const repo = new OidcKeyRepository(tx);
      let count = 0;
      for (const key of await repo.all(true))
        if (key.reseal(this.box)) {
          await repo.save(key);
          count++;
        }
      return count;
    });
  }

  /** 가장 새 서명 키. 없으면 하나 만든다 */
  private async signingKey(repo: OidcKeyRepository, now: Date): Promise<OidcKey> {
    const [newest] = await repo.all();
    if (newest) return newest;
    await repo.lockCreation();
    const [again] = await repo.all();
    if (again) return again;
    const made = OidcKey.create(this.box, now);
    await repo.save(made);
    return made;
  }
}
