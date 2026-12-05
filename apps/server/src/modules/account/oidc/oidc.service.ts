import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseService,
  Database,
  MemberActor,
  MemberSeats,
  SecretBox,
} from '../../platform';
import { OAuthError } from '../device/oauth-error';
import type { OidcAuthorizeInput, OidcTokenInput } from './oidc.input';
import { OidcQuery } from './oidc.query';
import { OidcTokenView } from './oidc.view';
import { OidcClient } from './oidc-client.policy';
import { OidcCode } from './oidc-code';
import { OidcCodeRepository } from './oidc-code.repository';
import { OidcKey } from './oidc-key';
import { OidcKeyRepository } from './oidc-key.repository';

// OIDC 쓰기 (docs/작업장.md 13.7, W2c): 로그인한 관리자 · 회원에게 코드를 주고, 코드를 ID 토큰 · 접근 토큰으로 바꾼다.
// 회원은 디자인 작업의 자리가 있어야 (workshop이 MemberSeats로 등록). 토큰은 서명한 것이라 표에 남지 않는다
@Injectable()
export class OidcService extends BaseService {
  static readonly TOKEN_SECONDS = 300;
  /** Penpot을 쓰는 자리의 이름 (MemberSeats) */
  static readonly TOOL = 'penpot';

  constructor(
    db: Database,
    private readonly client: OidcClient,
    private readonly box: SecretBox,
    private readonly seats: MemberSeats,
    private readonly oidc: OidcQuery,
    private readonly agents: AgentLogins,
  ) {
    super(db);
  }

  /**
   * 승인 요청 → 갈 곳: 로그인이 없으면 가입 · 로그인 화면, 자리가 없으면 access_denied, 아니면 코드와 함께 돌아갈 주소.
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
          : actor instanceof MemberActor && actor.id
            ? ['member', actor.id]
            : null;
    if (!subject && req.agentTicket === null)
      return `/search/join?return=${encodeURIComponent(req.path)}`;
    const spaceId = !subject
      ? null
      : subject[0] === 'agent'
        ? subject[1]
        : subject[0] === 'owner'
          ? actor.requireSpace()
          : (actor as MemberActor).memberSpaceId;
    const issued = await this.transaction(async (tx) => {
      if (!subject || !spaceId) return null;
      if (
        subject[0] === 'member' &&
        !(await this.seats.has(tx, spaceId, subject[1], OidcService.TOOL))
      )
        return null;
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

  /** 코드 → 토큰. 클라이언트 · 코드 · 사람(탈퇴 · 메일 없음)이 하나라도 틀리면 OAuth 오류 */
  async token(actor: Actor, req: OidcTokenInput): Promise<OidcTokenView> {
    this.client.assertClient(req.clientId, req.clientSecret);
    const issuer = await this.oidc.issuer(actor);
    return this.transaction(async (tx) => {
      const codes = new OidcCodeRepository(tx);
      const code = await codes.lockByCode(req.code);
      if (!code)
        throw new OAuthError('invalid_grant', '승인 코드가 맞지 않거나, 이미 썼거나, 만료됐어요');
      const now = new Date();
      code.redeem(OidcClient.ID, req.redirectUri, req.codeVerifier, now);
      await codes.save(code);
      const person = await OidcQuery.person(tx, code.subject);
      if (!person) throw new OAuthError('invalid_grant', '로그인할 수 없는 계정이에요');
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
