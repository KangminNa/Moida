import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, DeviceActor, RuleViolation, SecretBox } from '../../platform';
import type { DeviceRow } from '../account.tables';
import { SpaceQuery } from '../space/space.query';
import { AuthorizationPolicy } from './authorization.policy';
import { Device, DeviceCredential } from './device';
import type { AuthorizeInput, ConsentInput } from './device.input';
import {
  AuthorizationServerView,
  ConsentResultView,
  ConsentView,
  DeviceListView,
  DeviceView,
  OAuthAddressView,
  ProtectedResourceView,
} from './device.view';
import { DeviceScopes } from './device-scope.policy';
import { OAuthClient } from './oauth-client';
import { OAuthClientRepository } from './oauth-client.repository';

// 기기 읽기: 토큰 → 요청자(Guard), 기기 목록, 승인 화면, 승인 요청을 어디로 보낼지, OAuth 주소.
@Injectable()
export class DeviceQuery extends BaseQuery {
  private readonly policy: AuthorizationPolicy;

  constructor(
    db: Database,
    private readonly spaces: SpaceQuery,
    box: SecretBox,
  ) {
    super(db);
    this.policy = new AuthorizationPolicy(box);
  }

  /** Guard가 부른다: 팀원이 연결한 기기면 그 팀원의 것으로 (내보낸 팀원이면 null). 끊지 않은 기기의 살아 있는 토큰(OAuth access 또는 예비 기기 토큰)이면 기기, 아니면 null */
  async actorFor(token: string): Promise<DeviceActor | null> {
    const hash = DeviceCredential.hash(token);
    const [row] = await this.sql<
      (Pick<DeviceRow, 'id' | 'space_id' | 'scopes'> & { member: string | null })[]
    >`
      SELECT d.id, d.space_id, d.scopes, CASE WHEN m.role <> 'owner' THEN m.user_id END AS member
      FROM account.devices d LEFT JOIN account.space_members m ON m.user_id = d.user_id
      WHERE d.revoked_at IS NULL AND m.ended_at IS NULL AND d.id IN (
        SELECT device_id FROM account.oauth_tokens
        WHERE token_hash = ${hash} AND kind = 'access' AND revoked_at IS NULL AND expires_at > now()
        UNION
        SELECT device_id FROM account.device_tokens
        WHERE token_hash = ${hash} AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now()))`;
    if (!row) return null;
    return new DeviceActor(row.space_id, row.id, new Set(row.scopes), row.member);
  }

  /** 살아 있는 기기부터, 새로 연결한 순서로. 마지막으로 OAuth 토큰을 받은 때를 함께 */
  async list(actor: Actor): Promise<DeviceListView> {
    actor.assertOwner();
    const rows = await this.sql<(DeviceRow & { last_used: Date | null })[]>`
      SELECT d.*, (SELECT max(created_at) FROM account.oauth_tokens t WHERE t.device_id = d.id) AS last_used
      FROM account.devices d
      ORDER BY d.revoked_at IS NOT NULL, d.created_at DESC`;
    return new DeviceListView(rows.map((r) => new DeviceView(r, r.last_used)));
  }

  /** 주소들. 사이트 주소(사이트 정보)가 정해져 있어야 AI 도구가 찾아올 수 있다 */
  async addresses(actor: Actor): Promise<OAuthAddressView> {
    const { siteUrl } = await this.spaces.info(actor);
    if (!siteUrl) throw new RuleViolation('사이트 주소부터 정해 주세요 (관리 화면의 사이트 정보)');
    return new OAuthAddressView(siteUrl);
  }

  /** 인가 서버 안내 (RFC 8414): 기기에 줄 수 있는 권한까지 */
  async authorizationServer(actor: Actor): Promise<AuthorizationServerView> {
    return new AuthorizationServerView(await this.addresses(actor), Device.ALL_SCOPES);
  }

  /** 보호된 자원 안내 (RFC 9728) */
  async protectedResource(actor: Actor): Promise<ProtectedResourceView> {
    return new ProtectedResourceView(await this.addresses(actor));
  }

  /** 승인 요청을 승인 화면으로 보낼 주소, 또는 오류를 붙여 돌려보낼 주소 */
  async authorizeRedirect(actor: Actor, req: AuthorizeInput): Promise<string> {
    const { siteUrl } = await this.addresses(actor);
    const { hostedApps } = await this.spaces.info(actor);
    const client = await new OAuthClientRepository(this.sql).find(req.clientId);
    return this.policy.redirectFor(siteUrl, client, req, hostedApps);
  }

  /** 승인 화면 (로그인한 사람. 팀원은 자기 컴퓨터의 앱만). 권한은 앱이 요청한 기기 모양의 것(소식 · 수집 · 확장), 없으면 새 기기의 기본 권한 */
  consent(actor: Actor, req: ConsentInput): ConsentView {
    actor.assertPerson();
    DeviceScopes.assertAsks(actor.ownerId !== null, req.scopes);
    return new ConsentView(
      req.clientName,
      new URL(req.redirectUri).host,
      req.name,
      DeviceScopes.of(req.scopes),
      OAuthClient.appOf(req.redirectUri),
      DeviceScopes.profileOf(req.scopes) ? null : DeviceScopes.PRESETS,
    );
  }

  /** 거절: 오류를 붙여 AI 도구에게 돌려보낼 주소 */
  deniedRedirect(actor: Actor, req: ConsentInput): ConsentResultView {
    actor.assertPerson();
    return new ConsentResultView(this.policy.deniedRedirect(req));
  }
}
