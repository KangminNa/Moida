import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, ServiceKeys } from '../platform';
import { ServiceKeyController } from './service/service-key.api';
import { ServiceKeyQuery } from './service/service-key.query';
import { ServiceKeyService } from './service/service-key.service';
import { ServiceRunController } from './service/service-run.api';
import { ServiceRunQuery } from './service/service-run.query';
import { ServiceRunService } from './service/service-run.service';
import { ServiceWebhookGateway } from './service/service-webhook.gateway';
import { ServiceWebhookHandler } from './service/service-webhook.handler';

// 바깥 연결 (docs/바깥연결.md, 2026-12-07): 프로젝트에 묶인 키로 바깥 서비스가 Moda 에이전트에게 맡긴다.
//   키 확인은 account ActorGuard가 platform ServiceKeys로 묻고(/api/ext/), 요청이 끝나면 웹훅으로 알린다
@Injectable()
export class TaskServices implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskServices,
    ServiceKeyQuery,
    ServiceKeyService,
    ServiceRunService,
    ServiceRunQuery,
    ServiceWebhookGateway,
    ServiceWebhookHandler,
  ] as const;
  static readonly CONTROLLERS = [ServiceKeyController, ServiceRunController] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly serviceKeys: ServiceKeys,
    private readonly keys: ServiceKeyQuery,
    private readonly webhooks: ServiceWebhookHandler,
  ) {}

  onModuleInit(): void {
    this.serviceKeys.register({ open: (token, proof, now) => this.keys.open(token, proof, now) });
    this.workers.on(ServiceWebhookHandler.TOPIC, this.webhooks);
  }
}
