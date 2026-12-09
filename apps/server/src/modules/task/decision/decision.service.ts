import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseService } from '../../platform';
import type { DecisionNoteInput } from './decision.input';
import type { DecisionView } from './decision.view';
import { DecisionLog } from './decision-log';

// 판단 남기기 (MCP decision_note, 작업 토큰): 동작이 스스로 남기지 않는 판단을 에이전트가 적는다 (종류 note).
// 추가만 한다. 누가 어느 일에서 적었는지는 입력이 아니라 토큰에서 나온다
@Injectable()
export class DecisionService extends BaseService {
  async note(actor: Actor, req: DecisionNoteInput): Promise<DecisionView> {
    const agent = AgentActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      const at = { spaceId: agent.spaceId, taskId: agent.taskId, agentId: agent.agentId };
      const what = { choice: req.choice, rejected: req.rejected, reason: req.reason };
      return (await new DecisionLog(tx).record(at, 'note', req.code, what, now)).view();
    });
  }
}
