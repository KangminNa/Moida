import { Injectable } from '@nestjs/common';
import { Database, HostGate, SecretBox, type Sql } from '../../platform';
import type { ConnectorLogin } from './connector-login';
import { ExternalToolRepository } from './external-tool.repository';
import { OAuthGateway } from './oauth.gateway';
import { OAuthGrant } from './oauth-grant.policy';
import { OAuthLoginService } from './oauth-login.service';
import { OAuthMetadata, type OAuthServer } from './oauth-metadata.policy';

// MCP 커넥터의 OAuth 로그인 (C1, docs/MCP.md 8장). 흐름은 OAuthLoginService, 여기는 로그인 서버 찾기만:
// ① 보호된 자원 정보(RFC 9728) → ② 로그인 서버 정보(RFC 8414 · OIDC). 클라이언트는 관리자가 넣은 것, 없으면 동적 등록.
// 요청 권한은 정해 둔 것(oauth_scope)이 앞서고, 로그인 주소에는 그 로그인 서버가 갱신 토큰을 주는 값을 더한다
@Injectable()
export class ExternalToolOAuthService extends OAuthLoginService<ConnectorLogin> {
  /** 돌아올 주소의 경로 (사이트 주소 뒤, 웹이 서버로 넘긴다) */
  static readonly CALLBACK_PATH = '/api/external-tools/oauth/callback';
  protected readonly callbackPath = ExternalToolOAuthService.CALLBACK_PATH;

  constructor(db: Database, box: SecretBox, gateway: OAuthGateway, gate: HostGate) {
    super(db, box, gateway, gate);
  }

  protected store(tx: Sql): ExternalToolRepository {
    return new ExternalToolRepository(tx);
  }

  protected async findServer(login: ConnectorLogin, redirectUri: string): Promise<OAuthServer> {
    const resource = OAuthMetadata.resource(
      await this.gateway.firstJson(OAuthMetadata.resourceUrls(login.url)),
      login.url,
    );
    const meta = await this.gateway.firstJson(OAuthMetadata.serverUrls(resource.issuer));
    const scope = login.scope ?? resource.scope;
    return OAuthMetadata.server(meta, resource.issuer, scope, login.server, redirectUri);
  }

  /** 로그인 서버마다 갱신 토큰을 받는 값 (Google: access_type · prompt, 2026-12-13) */
  protected override extraParams(
    _login: ConnectorLogin,
    server: OAuthServer,
  ): Readonly<Record<string, string>> {
    return OAuthGrant.issuerParams(server.issuer);
  }
}
