import { type Sql, ValueList } from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { PLAN_USAGE_TOOL } from '../task.tables';
import { PlanUsage } from '../usage/plan-usage';
import { PlanUsageRepository } from '../usage/plan-usage.repository';
import { RunUsageRepository } from '../usage/run-usage.repository';
import type { Task } from './task';
import type { ReportProgressInput } from './task.input';

// 진행 보고(JobService.report)가 남기는 쓴 양: 에이전트의 한 달 한도 · 구독 사용률 · 실행마다의 쪼갠 사용량. 보고의 트랜잭션 안에서 부른다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 기록 한 곳
export class JobUsage {
  /** 쓴 토큰을 한 달 한도에 더한다. 넘기면 에이전트를 멈추고 한도 올리기 결재를 올린다 */
  static async charge(tx: Sql, task: Task, tokens: number, now: Date): Promise<void> {
    if (tokens === 0 || task.agentId === null) return;
    const agents = new AgentRepository(tx);
    const agent = await agents.lock(task.spaceId, task.agentId);
    const used = await agents.usedThisMonth(agent.id, now);
    if (!agent.overLimit(used)) return;
    agent.pause();
    await agents.save(agent);
    await new ApprovalRepository(tx).save(Approval.raiseLimit(agent, used, now));
  }

  /**
   * 구독 사용률과 이 실행의 쪼갠 사용량(2026-12-01 비용 보기)을 남긴다. 어느 도구의 값인지는 러너의 말이 아니라
   * 작업이 정한다 (엔진을 고른 일은 그 엔진, 2026-11-28). 구독 사용률은 에이전트의 일만 · 모르는 창은 뺀다
   */
  static async note(
    tx: Sql,
    task: Task,
    runnerId: string,
    req: ReportProgressInput,
    now: Date,
  ): Promise<void> {
    if (req.planUsage.length === 0 && req.runUsage === null) return;
    const agentTool =
      task.agentId === null
        ? null
        : (await new AgentRepository(tx).load(task.spaceId, task.agentId)).tool;
    const tool = task.toolFor(agentTool);
    if (tool === null) return;
    if (req.runUsage !== null)
      await new RunUsageRepository(tx).save(
        task.id,
        runnerId,
        tool,
        req.runUsage.usage,
        now,
        req.runId,
      );
    if (agentTool === null || !ValueList.has(PLAN_USAGE_TOOL, tool)) return;
    const seen = PlanUsage.WINDOWS.flatMap((window) => {
      const last = req.planUsage.findLast((p) => p.fields.period === window);
      return last ? [PlanUsage.seen(task.spaceId, tool, last.fields, now)] : [];
    });
    await new PlanUsageRepository(tx).save(seen);
  }
}
