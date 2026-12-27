import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { SiteFlowService } from './site-flow.service';

// 새것 자동화의 스케줄을 웹에서 켜고 끄거나 지웠다 (잇단 실패로 꺼진 것도, docs/허브.md 8p장): 확인하는 앱에 알린다. 두 번 불려도 하나
@Injectable()
export class FlowSwitchedHandler extends BaseHandler {
  static readonly TOPIC = 'task.flow.switched';

  constructor(private readonly flows: SiteFlowService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const flowId = event.text('flowId');
    if (flowId !== null) await this.flows.follow(event.spaceId, flowId);
  }
}
