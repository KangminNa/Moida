import { Injectable } from '@nestjs/common';
import { ApprovedActor, BaseHandler, CapabilityRegistry, type DomainEvent } from '../../platform';
import { CapabilityGrantedInput } from './capability.input';

// 승인한 능력의 실행 (Moida 2 S1): 기능마다 따로 두던 승인 처리기를 이것 하나로 모은다.
// 등록부에 없는 동작(아직 옮기지 않은 결재)은 넘어간다: 그 동작을 가진 모듈의 처리기가 받는다.
// 결과는 능력을 가진 모듈이 지금처럼 이벤트(approvalId · outcome)로 남기고 ApprovalResultHandler가 작업을 끝낸다.
// 두 번 받아도 같다: runApproved가 결재마다 한 번만 실행한다 (능력의 약속)
@Injectable()
export class CapabilityApprovedHandler extends BaseHandler {
  static readonly TOPIC = 'task.approval.granted';

  constructor(private readonly registry: CapabilityRegistry) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const action = event.data.action;
    if (typeof action !== 'string' || !this.registry.has(action)) return;
    const capability = this.registry.get(action);
    const runApproved = capability.runApproved;
    if (!runApproved) return;
    const req = CapabilityGrantedInput.from(event.data);
    await runApproved.call(
      capability,
      new ApprovedActor(event.spaceId, req.decidedBy, req.approvalId, req.action),
      {
        input: req.input,
        payload: req.payload,
        target: { kind: req.targetKind, id: req.targetId, version: req.targetVersion },
      },
    );
  }
}
