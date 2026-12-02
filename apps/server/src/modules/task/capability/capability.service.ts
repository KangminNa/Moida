import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  type BaseCapability,
  CapabilityGate,
  Forbidden,
  type ToolAnswer,
} from '../../platform';
import { RequestApprovalInput } from '../approval/approval.input';
import { ApprovalService } from '../approval/approval.service';
import { CapabilityAskInput } from './capability.input';
import { CapabilityDoneView } from './capability.view';

// 능력 부르기 (Moida 2 S1, docs/운영.md 8.1): 부르는 길 하나. MCP 도구(mcp의 CapabilityTool)가 메서드 하나로 부른다.
//   바로 하는 능력(read · write · tune): 그 자리에서 실행하고 답한다 (tune은 능력의 실행이 관리자에게 알림을 남긴다, D1)
//   승인을 거치는 능력: 능력이 정한 대상의 지금 버전으로 결재를 올리고(동작 이름 = 능력 이름) 작업은 기다린다.
//     입력은 결재의 payload.input에 남고, 승인되면 CapabilityApprovedHandler가 같은 입력으로 실행한다.
//     AI가 동작 이름 · 대상 · 버전을 적지 않는다: 옛 버전으로 승인되는 일이 없다
// 트랜잭션은 결재를 올리는 ApprovalService가 연다 (대상 읽기는 그 전에, 트랜잭션 밖에서)
@Injectable()
export class CapabilityService {
  constructor(private readonly approvals: ApprovalService) {}

  async invoke(
    actor: Actor,
    capability: BaseCapability<unknown>,
    raw: unknown,
  ): Promise<ToolAnswer> {
    actor.assertCan(capability.scope);
    if (!CapabilityGate.approves(capability.effects)) {
      const run = capability.run;
      if (!run) throw new Error(`실행이 없는 능력이에요: ${capability.name}`);
      return new CapabilityDoneView(await run.call(capability, actor, capability.input(raw)));
    }
    // 승인은 작업에 묶인다: 작업 토큰만 올린다 (관리자는 콘솔에서 직접 한다)
    if (!(actor instanceof AgentActor)) throw new Forbidden(capability.name);
    const asked = CapabilityAskInput.from(raw);
    const input = capability.input(asked.input);
    const target = capability.target;
    if (!target) throw new Error(`대상이 없는 능력이에요: ${capability.name}`);
    const { kind, id, version } = await target.call(capability, actor, input);
    const approval = await this.approvals.request(
      actor,
      RequestApprovalInput.of(asked.requestId, {
        action: capability.name,
        target_kind: kind,
        target_id: id,
        target_version: version,
        note: asked.note,
      }),
      { input: asked.input },
    );
    return approval.requestedView();
  }
}
