import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseQuery,
  Database,
  HostGate,
  Jws,
  type PublicJwk,
  type Sql,
} from '../../platform';
import type { OidcCodeRow } from '../account.tables';
import { OAuthError } from '../device/oauth-error';
import type { OidcBearerInput } from './oidc.input';
import { OidcDiscoveryView, OidcJwksView, OidcStatusView, OidcUserView } from './oidc.view';
import { OidcKeyRepository } from './oidc-key.repository';

/** 로그인한 사람 */
type Subject = [OidcCodeRow['subject_kind'], string];

// OIDC 읽기 (docs/작업장.md 13.7): 안내 문서 · 공개 키 · 접근 토큰으로 사람 읽기. 누구나 부른다 (Penpot의 서버)
@Injectable()
export class OidcQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  /** issuer: <사이트>/oidc. 사이트 주소가 없으면 OIDC를 쓰지 못한다 */
  async issuer(_actor: Actor): Promise<string> {
    const site = await this.gate.siteOrigin();
    if (!site) throw new OAuthError('server_error', '사이트 주소가 정해지지 않았어요', 503);
    return `${site}/oidc`;
  }

  async discovery(actor: Actor): Promise<OidcDiscoveryView> {
    return new OidcDiscoveryView(await this.issuer(actor));
  }

  async jwks(actor: Actor): Promise<OidcJwksView> {
    return new OidcJwksView(await this.publicKeys(actor));
  }

  /** 설정 › Penpot의 연결 확인용: 서명 키가 있는지, 로그인할 관리자 메일이 있는지 */
  async status(actor: Actor): Promise<OidcStatusView> {
    actor.assertOwner();
    const keys = await this.publicKeys(actor);
    const person = await OidcQuery.person(this.sql, ['owner', actor.id ?? '']);
    return new OidcStatusView(keys.length, person !== null);
  }

  /** 접근 토큰(이 서버가 서명 · 5분 · access)의 사람. 틀리면 401 invalid_token */
  async user(actor: Actor, req: OidcBearerInput): Promise<OidcUserView> {
    const claims = Jws.verify(req.token, await this.publicKeys(actor));
    const issuer = await this.issuer(actor);
    const ok =
      claims !== null &&
      claims.iss === issuer &&
      claims.typ === 'access' &&
      typeof claims.exp === 'number' &&
      claims.exp * 1000 > Date.now() &&
      typeof claims.sub === 'string';
    const subject = ok ? OidcQuery.subjectOf(String(claims?.sub)) : null;
    const person = subject ? await OidcQuery.person(this.sql, subject) : null;
    if (!person) throw new OAuthError('invalid_token', '접근 토큰이 맞지 않거나 만료됐어요', 401);
    return person;
  }

  private async publicKeys(_actor: Actor): Promise<PublicJwk[]> {
    return (await new OidcKeyRepository(this.sql).all()).map((k) => k.jwk);
  }

  /** sub 글자 (owner:<id> · agent:<공간 id>. 예전 member:<id>는 없앴다) → 사람 */
  static subjectOf(sub: string): Subject | null {
    const m = /^(owner|agent):([0-9a-f-]{36})$/.exec(sub);
    return m ? [m[1] as Subject[0], m[2] as string] : null;
  }

  /** 사람의 메일 · 이름. 메일이 없으면 null (Penpot은 메일로 사람을 맞춘다). agent는 그 공간의 Moda 에이전트 */
  static async person(sql: Sql, [kind, id]: Subject): Promise<OidcUserView | null> {
    if (kind === 'agent')
      return new OidcUserView(`agent:${id}`, AgentLogins.MODA_EMAIL, AgentLogins.MODA_NAME);
    if (kind !== 'owner') return null;
    const [row] = await sql<{ email: string; name: string | null }[]>`
      SELECT login AS email, display_name AS name FROM account.users WHERE id = ${id}`;
    if (!row?.email?.includes('@')) return null;
    return new OidcUserView(`${kind}:${id}`, row.email, row.name || row.email.split('@')[0] || '');
  }
}
