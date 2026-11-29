import { Injectable } from '@nestjs/common';
import { BaseDueJob, SystemActor } from '../../platform';
import { ApiConnectorRepository } from './api-connector.repository';
import { ApiConnectorOAuthService } from './api-connector-oauth.service';

// 끝나 가는 API 커넥터의 OAuth 토큰을 서버가 갱신한다 (2026-11-29, MCP 커넥터의 ExternalToolRefreshJob과 같다).
// 마감 작업: 가장 이른 다시 볼 때(token_refresh_at)에 깬다. 로그인 칸의 저장(ApiConnectorRepository.saveLogin)이 깨운다
@Injectable()
export class ApiConnectorRefreshJob extends BaseDueJob {
  readonly name = ApiConnectorRepository.REFRESH_JOB;

  constructor(private readonly oauth: ApiConnectorOAuthService) {
    super();
  }

  run(now: Date): Promise<Date | null> {
    return this.oauth.refreshDue(new SystemActor(), now);
  }
}
