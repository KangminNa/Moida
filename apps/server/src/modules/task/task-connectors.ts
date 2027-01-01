import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, Credentials, SecretRotation, SystemActor } from '../platform';
import { ApiCallGateway } from './api-connector/api-call.gateway';
import { ApiCallJob } from './api-connector/api-call.job';
import { ApiCallService } from './api-connector/api-call.service';
import { ApiConnectorController } from './api-connector/api-connector.api';
import { ApiConnectorQuery } from './api-connector/api-connector.query';
import { ApiConnectorService } from './api-connector/api-connector.service';
import { ApiConnectorOAuthController } from './api-connector/api-connector-oauth.api';
import { ApiConnectorOAuthService } from './api-connector/api-connector-oauth.service';
import { ApiConnectorRefreshJob } from './api-connector/api-connector-refresh.job';
import { ApiDecisionHandler } from './api-connector/api-decision.handler';
import { ConnectController } from './connect/connect.api';
import { ConnectQuery } from './connect/connect.query';
import { ConnectService } from './connect/connect.service';
import { KnownServicesQuery } from './connect/known-services.query';
import { McpAskGateway } from './connect/mcp-ask.gateway';
import { ServicesHereQuery } from './connect/services-here.query';
import { ConnectorRelayController } from './external-tool/connector-relay.api';
import { ConnectorRelayGateway } from './external-tool/connector-relay.gateway';
import { ConnectorRelayService } from './external-tool/connector-relay.service';
import { EgressHostsGateway } from './external-tool/egress-hosts.gateway';
import { EgressHostsJob } from './external-tool/egress-hosts.job';
import { ExternalToolQuery } from './external-tool/external-tool.query';
import { ExternalToolService } from './external-tool/external-tool.service';
import { GithubCredential } from './external-tool/github-credential.policy';
import { RegistryCopyJob } from './tool-finder/registry-copy.job';
import { RegistryCopyQuery } from './tool-finder/registry-copy.query';
import { RegistryCopyService } from './tool-finder/registry-copy.service';
import { ToolFinderQuery } from './tool-finder/tool-finder.query';
import { ToolRegistryGateway } from './tool-finder/tool-registry.gateway';

// API 커넥터를 에이전트 · 서버 키 바꾸기에 잇는다 (2026-11-24, task.module이 길어지지 않게 TaskSettings처럼 따로).
//   결재가 정해지면 커넥터를 켜거나 한 번 부르고(ApiDecisionHandler), 상태 묻기 · 파일 받기는 마감 작업(ApiCallJob),
//   OAuth 로그인(2026-11-29)의 토큰 갱신은 마감 작업(ApiConnectorRefreshJob), 서버 키를 바꾸면 키 · 토큰 · 클라이언트 비밀값을 다시 잠근다.
//   MCP 자동 허용 (2026-12-12): 켜진 원격 MCP의 호스트를 30초마다 서버 러너의 나가는 프록시 파일에 (EgressHostsJob)
//   GitHub 자격 (M1, 2026-12-06): 토큰은 MCP 목록의 GitHub 항목에만 두고 code-github가 쓸 때마다 빌린다 (platform Credentials)
@Injectable()
export class TaskConnectors implements OnModuleInit {
  /** 모듈의 providers에 펼치는 것 (API 커넥터 · 도구 찾기) */
  static readonly PROVIDERS = [
    TaskConnectors,
    ApiConnectorQuery,
    ApiConnectorService,
    ApiCallService,
    ApiCallGateway,
    ApiCallJob,
    ApiConnectorOAuthService,
    ApiConnectorRefreshJob,
    ApiDecisionHandler,
    ToolRegistryGateway,
    ToolFinderQuery,
    // 레지스트리의 사본 받기 · 찾아서 더하기 (2027-01-01, docs/MCP.md 13장)
    RegistryCopyQuery,
    RegistryCopyService,
    RegistryCopyJob,
    McpAskGateway,
    ConnectQuery,
    ConnectService,
    KnownServicesQuery,
    ServicesHereQuery,
    // MCP 자동 허용 (2026-12-12): 켜진 원격 MCP의 호스트를 서버 러너의 나가는 프록시 파일에. 파일이 없는 배포 · 테스트는 쓰지 않는다
    {
      provide: EgressHostsGateway,
      useFactory: () => new EgressHostsGateway(process.env.MOIDA_EGRESS_HOSTS_FILE?.trim() || null),
    },
    EgressHostsJob,
    // 원격 MCP를 서버가 이어 주기: 사람 컴퓨터의 앱에 MCP의 토큰을 보내지 않는다
    ConnectorRelayGateway,
    ConnectorRelayService,
  ] as const;

  /** 모듈의 controllers에 펼치는 것 */
  static readonly CONTROLLERS = [
    ApiConnectorController,
    ApiConnectorOAuthController,
    ConnectorRelayController,
    ConnectController,
  ] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly rotation: SecretRotation,
    private readonly decisions: ApiDecisionHandler,
    private readonly calls: ApiCallJob,
    private readonly refresh: ApiConnectorRefreshJob,
    private readonly connectors: ApiConnectorService,
    private readonly credentials: Credentials,
    private readonly toolQuery: ExternalToolQuery,
    private readonly externalTools: ExternalToolService,
    private readonly egressHosts: EgressHostsJob,
    private readonly copies: RegistryCopyJob,
  ) {}

  onModuleInit(): void {
    for (const topic of ApiDecisionHandler.TOPICS) this.workers.on(topic, this.decisions);
    this.workers.due(this.calls);
    this.workers.due(this.refresh);
    this.workers.due(this.copies);
    this.workers.every(this.egressHosts, EgressHostsJob.EVERY_MS);
    this.rotation.register('task.api_connectors', (actor) => this.connectors.resealSecrets(actor));
    this.credentials.register(GithubCredential.KIND, {
      token: (spaceId) => this.toolQuery.githubToken(new SystemActor(), spaceId),
      adopt: (value) => this.externalTools.adoptGithub(new SystemActor(), value),
    });
  }
}
