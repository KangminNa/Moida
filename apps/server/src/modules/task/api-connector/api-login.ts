import { RuleViolation } from '../../platform';
import { OAuthLogin } from '../external-tool/oauth-login';
import type { ApiConnectorNew, ApiConnectorRow } from '../task.tables';
import type { ApiOAuth } from './api-oauth.policy';
import { ApiSpec } from './api-spec.policy';

// API 커넥터 하나의 OAuth 로그인 (2026-11-29, task.api_connectors의 로그인 칸). 흐름은 OAuthLogin (MCP 커넥터와 같다).
// 이 표만의 것: 로그인이 묶인 주소는 기본 주소(base), 토큰을 쓸 자원(RFC 8707)은 보내지 않는다,
// 로그인 서버 · 범위 · 더 보낼 값은 지금 정의서의 auth(ApiOAuth)에서, 제안 중인 커넥터는 로그인하지 않는다
export class ApiLogin extends OAuthLogin<ApiConnectorRow, ApiConnectorNew> {
  static restore(row: ApiConnectorRow): ApiLogin {
    return new ApiLogin(row);
  }

  /** 기본 주소 */
  get url(): string {
    return this.row.base;
  }

  /** API 커넥터는 resource를 보내지 않는다 (모르는 값을 거절하는 로그인 서버가 있다) */
  get resource(): null {
    return null;
  }

  protected get purposePrefix(): string {
    return 'api-connector-oauth';
  }

  /** 지금 정의서의 로그인 설정 */
  spec(): ApiOAuth {
    const oauth = ApiSpec.stored(this.row.spec).oauth;
    if (!oauth) throw new RuleViolation('OAuth 로그인 커넥터가 아니에요');
    return oauth;
  }

  /** 제안 중인 커넥터는 승인 뒤에 로그인한다 */
  assertApproved(): void {
    if (this.row.status === 'proposed')
      throw new RuleViolation('승인한 커넥터만 로그인해요. 승인에서 먼저 정해요');
  }
}
