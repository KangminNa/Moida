import type { Sql } from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRepository } from '../agent/agent.repository';
import { RunnerRepository } from '../runner/runner.repository';
import type { Task } from './task';
import { TaskRepository } from './task.repository';
import { TaskEngine } from './task-engine.policy';

/**
 * 검토 일은 만든 쪽과 다른 엔진으로 (K3b-2, 2026-12-06: PR 검토 code_review). 기능 패키지가 맡긴 검토 일의 payload.reviewOf가
 * 검토할 일(코드 작업)을 가리키면, 그 일이 돈 엔진과 맡을 에이전트(Moda)의 도구가 같을 때 다른 엔진으로 일할 러너가 있으면
 * payload.runtime.tool로 바꾼다 (검증 루프 · 대화 검토와 같은 규칙, TaskEngine.other). 없으면 그대로 (같은 엔진으로라도 검토한다).
 * 부르는 쪽(TaskService.open)의 트랜잭션에서
 */
export class ReviewEngine {
  constructor(
    private readonly tx: Sql,
    private readonly spaceId: string,
  ) {}

  async pick(task: Task, payload: unknown, reviewer: Agent, now: Date): Promise<void> {
    const of =
      payload !== null && typeof payload === 'object'
        ? (payload as { reviewOf?: unknown }).reviewOf
        : undefined;
    if (typeof of !== 'string') return;
    const made = await new TaskRepository(this.tx).findIn(this.spaceId, of);
    if (!made?.agentId) return;
    const maker = await new AgentRepository(this.tx)
      .load(this.spaceId, made.agentId)
      .catch(() => null);
    const madeTool = made.toolFor(maker?.tool ?? null);
    if (madeTool === null || madeTool !== reviewer.tool) return;
    const live = await new RunnerRepository(this.tx).liveEngines(
      this.spaceId,
      TaskEngine.liveSince(now),
    );
    const other = TaskEngine.other(madeTool, live);
    if (other) task.declare((p) => ({ ...p, runtime: { tool: other } }));
  }
}
