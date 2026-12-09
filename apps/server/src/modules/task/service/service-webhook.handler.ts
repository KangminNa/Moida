import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ServiceKeyQuery } from './service-key.query';
import { ServiceRun } from './service-run';
import { ServiceRunService } from './service-run.service';
import { ServiceWebhookGateway } from './service-webhook.gateway';

// 바깥 요청이 끝나면(task.service_run.finished) 키에 웹훅 주소가 있을 때 알린다 (docs/바깥연결.md).
// 보낸 뒤 notified_at을 적어 두 번 받아도 한 번만 보낸다. 실패하면 던져서 outbox가 다시 보낸다
@Injectable()
export class ServiceWebhookHandler extends BaseHandler {
  static readonly TOPIC = ServiceRun.FINISHED;

  constructor(
    private readonly keys: ServiceKeyQuery,
    private readonly runs: ServiceRunService,
    private readonly gateway: ServiceWebhookGateway,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const actor = new SystemActor();
    const runId = event.text('runId');
    if (runId === null) return;
    const order = await this.keys.webhook(actor, event.spaceId, runId);
    if (order === null) return;
    await this.gateway.send(order, new Date());
    await this.runs.noteNotified(actor, event.spaceId, runId);
  }
}
