import { Injectable } from '@nestjs/common';
import { Database, HostGate, SecretBox, type Sql } from '../../platform';
import { OAuthGateway } from '../external-tool/oauth.gateway';
import { OAuthLoginService } from '../external-tool/oauth-login.service';
import { OAuthMetadata, type OAuthServer } from '../external-tool/oauth-metadata.policy';
import { ApiConnectorRepository } from './api-connector.repository';
import type { ApiLogin } from './api-login';

// API 커넥터의 OAuth 로그인 (2026-11-29, docs/MCP.md 9장). 흐름은 OAuthLoginService(MCP 커넥터와 같다), 여기는 이 커넥터만의 것:
// 로그인 서버는 서버가 스스로 찾는다: 정의서에 아무것도 없으면 기본 주소의 보호된 자원 정보(RFC 9728) → 로그인 서버 정보(RFC 8414 · OIDC),
// issuer만 있으면 로그인 서버 정보부터, 정보 문서가 없는 서버만 정의서의 authorize_url · token_url 그대로. 범위 · 더 보낼 값도 정의서에서.
// 클라이언트는 로그인 서버가 동적 등록을 받으면 등록하고, 없으면 관리자가 넣은 것 (넣지 않았으면 로그인을 시작할 때 그것을 묻는다)
@Injectable()
export class ApiConnectorOAuthService extends OAuthLoginService<ApiLogin> {
  /** 돌아올 주소의 경로 (사이트 주소 뒤, 웹이 서버로 넘긴다) */
  static readonly CALLBACK_PATH = '/api/api-connectors/oauth/callback';
  protected readonly callbackPath = ApiConnectorOAuthService.CALLBACK_PATH;

  constructor(db: Database, box: SecretBox, gateway: OAuthGateway, gate: HostGate) {
    super(db, box, gateway, gate);
  }

  protected store(tx: Sql): ApiConnectorRepository {
    return new ApiConnectorRepository(tx);
  }

  protected override assertStartable(login: ApiLogin): void {
    login.assertApproved();
  }

  protected override extraParams(login: ApiLogin): Readonly<Record<string, string>> {
    return login.spec().params;
  }

  protected async findServer(login: ApiLogin, redirectUri: string): Promise<OAuthServer> {
    const oauth = login.spec();
    if (oauth.authorizeUrl !== null && oauth.tokenUrl !== null)
      return OAuthMetadata.direct(
        oauth.authorizeUrl,
        oauth.tokenUrl,
        oauth.scope,
        oauth.clientAuthMethod,
      );
    // 찾게 두었으면 기본 주소의 보호된 자원 정보(RFC 9728)에서 로그인 서버와 범위를 (정의서의 범위가 먼저)
    const found =
      oauth.issuer !== null
        ? { issuer: oauth.issuer, scope: null }
        : OAuthMetadata.resource(
            await this.gateway.firstJson(OAuthMetadata.resourceUrls(login.url)),
            login.url,
          );
    const meta = await this.gateway.firstJson(OAuthMetadata.serverUrls(found.issuer));
    const scope = oauth.scope ?? found.scope;
    return OAuthMetadata.server(meta, found.issuer, scope, login.server, redirectUri);
  }
}
