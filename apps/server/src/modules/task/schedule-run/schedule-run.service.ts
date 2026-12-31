import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Database,
  Forbidden,
  HubDevices,
  RuleViolation,
  SystemActor,
} from '../../platform';
import { ChatResult } from '../chat/chat-result.policy';
import { ScheduleRepository } from '../schedule/schedule.repository';
import { Task } from '../task/task';
import { TaskStates } from '../task/task-states.policy';
import type { ScheduleRunOutcome } from '../task.tables';
import { ScheduleRun } from './schedule-run';
import type { RunHeldInput, RunResultInput } from './schedule-run.input';
import { type ScheduledTask, ScheduleRunRepository } from './schedule-run.repository';
import { RunNotedView } from './schedule-run.view';
import { ScheduleRuns } from './schedule-runs';

// 스케줄의 실행 기록 쓰기 (2026-12-31, docs/허브.md 8r장). 셋이 남긴다:
//   Moda가 끝내며 (result, MCP run_result) · Moida 앱이 보내기 직전에 멈추거나 사람이 눌렀을 때 (held, MCP run_held) ·
//   아무도 남기지 않은 채 일이 끝났을 때 (finish, ScheduleFollowHandler)
// 멈춰 둔 뒤의 끝남은 앱에서 사람이 누른 것만 받는다: Moda가 다른 길로 보내고 끝났다고 적지 못한다 (원칙 7)
@Injectable()
export class ScheduleRunService extends BaseService {
  constructor(
    db: Database,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  async result(actor: Actor, req: RunResultInput): Promise<RunNotedView> {
    const { spaceId, taskId } = AgentActor.require(actor);
    return this.transaction(async (tx) => {
      const store = new ScheduleRunRepository(tx);
      const at = await store.placeOf(spaceId, taskId);
      if (!at)
        throw new RuleViolation('스케줄이 맡긴 일에서만 결과를 남겨요').because('not_scheduled');
      const now = await store.outcomeOf(at.taskId);
      if (now === ScheduleRun.HELD || now === req.outcome) return new RunNotedView(now);
      await new ScheduleRuns(tx).note(at, req.outcome, req.note, new Date());
      return new RunNotedView(req.outcome);
    });
  }

  /** 스케줄이 맡기지 않은 일이면 남기지 않는다 (앱은 어느 일이든 멈춰 두고 물어본다) */
  async held(actor: Actor, req: RunHeldInput): Promise<RunNotedView> {
    actor.assertCan(Actor.HUB);
    const hubId = await this.hubDevices.hubOf(actor);
    if (hubId === null || actor.ownerId !== null) throw new Forbidden(Actor.HUB);
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const store = new ScheduleRunRepository(tx);
      const at = await store.placeOf(spaceId, req.taskId);
      if (at?.runsOn !== hubId) return new RunNotedView(null);
      const now = await store.outcomeOf(at.taskId);
      const press = req.outcome !== ScheduleRun.HELD;
      // 누른 것은 멈춰 둔 차례에만, 멈춤은 한 번만
      if (press !== (now === ScheduleRun.HELD)) return new RunNotedView(now);
      await new ScheduleRuns(tx).note(at, req.outcome, req.note, new Date(), req.locked);
      return new RunNotedView(req.outcome);
    });
  }

  /** 스케줄의 일이 끝났다: 남긴 결과가 없으면 끝남 · 실패 · 건너뜀(사람이 멈춤)을 적는다. 두 번 불려도 한 줄이다 */
  async finish(actor: Actor, spaceId: string, taskId: string): Promise<void> {
    SystemActor.require(actor);
    await this.transaction(async (tx) => {
      const store = new ScheduleRunRepository(tx);
      const at = await store.placeOf(spaceId, taskId);
      if (at?.taskId !== taskId) return;
      // 같은 스케줄의 기록은 하나씩 쓴다 (지운 스케줄이면 잠글 것이 없다)
      await new ScheduleRepository(tx).lockOrNull(spaceId, at.scheduleId);
      if (!TaskStates.isFinished(at.status) || (await store.outcomeOf(taskId)) !== null) return;
      const { outcome, note } = ScheduleRunService.ended(at);
      await new ScheduleRuns(tx).note(at, outcome, note, new Date());
    });
  }

  private static ended(task: ScheduledTask): { outcome: ScheduleRunOutcome; note: string } {
    if (task.status === Task.DONE)
      return { outcome: ScheduleRun.DONE, note: ChatResult.textOf(task.result) };
    if (task.status === Task.FAILED) {
      const error = task.result?.error;
      return { outcome: ScheduleRun.FAILED, note: typeof error === 'string' ? error : '' };
    }
    return { outcome: ScheduleRun.SKIPPED, note: '사람이 멈췄어요' };
  }
}
