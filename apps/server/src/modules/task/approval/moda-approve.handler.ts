import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { ApprovalService } from './approval.service';
import { ModaApprove } from './moda-approve.policy';

// 일 안의 승인(ModaApprove)이 올라오면 Moda의 이름으로 바로 정한다 (2026-12-07). 자동 모드면 붙이기 둘도 (2026-12-14). 두 번 받아도 결과가 같다
// (이미 정해진 결재는 그대로 둔다)
@Injectable()
export class ModaApproveHandler extends BaseHandler {
  static readonly TOPIC = 'task.approval.requested';

  constructor(private readonly approvals: ApprovalService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const approvalId = event.text('approvalId');
    const action = event.text('action');
    if (approvalId === null || action === null) return;
    // 자동 모드의 붙이기는 켜짐 · 대상 주소를 서비스가 트랜잭션 안에서 다시 본다
    if (
      !ModaApprove.covers(action, event.data.payload) &&
      !ModaApprove.AUTO_ACTIONS.includes(action)
    )
      return;
    await this.approvals.decideForModa(new SystemActor(), event.spaceId, approvalId);
  }
}
