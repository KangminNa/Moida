import type { ExternalToolNew, ExternalToolRow } from '../task.tables';
import { OAuthLogin } from './oauth-login';

// MCP 커넥터 하나의 OAuth 로그인 (C1, task.external_tools의 로그인 칸). 흐름은 OAuthLogin, 여기는 이 표만의 것:
// 토큰을 쓸 자원은 MCP 주소(RFC 8707), 연결하면 updated_at을 바꿔 연결 확인을 다시 맡긴다 (ExternalToolRepository.saveLogin이 깨운다)
export class ConnectorLogin extends OAuthLogin<ExternalToolRow, ExternalToolNew> {
  static restore(row: ExternalToolRow): ConnectorLogin {
    return new ConnectorLogin(row);
  }

  /** MCP 주소 */
  get url(): string {
    return this.row.url;
  }

  /** MCP 주소 = 토큰을 쓸 자원 (RFC 8707 resource) */
  get resource(): string {
    return this.row.url;
  }

  /** 정해 둔 요청 권한 (추천 커넥터의 scope, 2026-12-13). 없으면 null: 서버가 알려 준 권한 전부 */
  get scope(): string | null {
    return this.row.oauth_scope ?? null;
  }

  protected get purposePrefix(): string {
    return 'external-tool-oauth';
  }

  protected override connected(now: Date): void {
    this.put('updated_at', now);
  }
}
