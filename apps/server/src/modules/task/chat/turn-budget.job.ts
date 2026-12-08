import { Injectable, type OnModuleInit } from '@nestjs/common';
import { BaseDueJob, CoreWorkers, SystemActor } from '../../platform';
import { Task } from '../task/task';
import { TurnBudget } from './turn-budget.policy';
import { TurnBudgetQuery } from './turn-budget.query';
import { TurnBudgetService } from './turn-budget.service';

// 요청 예산 지키기 (2026-12-08): 일하는 대화의 요청이 있는 동안 1분마다 쓴 것을 세어 넘었으면 멈추고, 80%면 한 번 알린다.
// 맡을 러너 없이 10분 넘게 기다린 대화의 일은 까닭과 함께 취소한다. 일이 바뀌면(task.task.changed) 다시 깬다
@Injectable()
export class TurnBudgetJob extends BaseDueJob implements OnModuleInit {
  readonly name = 'task.turn_budget';
  private static readonly EVERY_MS = 60_000;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly query: TurnBudgetQuery,
    private readonly budget: TurnBudgetService,
  ) {
    super();
  }

  onModuleInit(): void {
    this.workers.due(this, Task.CHANGED);
  }

  async run(now: Date): Promise<Date | null> {
    const system = new SystemActor();
    const stuck = await this.query.stuck(system, now);
    if (stuck.length > 0) await this.budget.dropStuck(system, stuck, now);
    const open = await this.query.openRequests(system, now);
    for (const row of open) {
      const next = TurnBudget.next(row.usage, row.limits);
      if (next && 'stop' in next) await this.budget.stop(system, row, next.stop, now);
      else if (next) await this.budget.warn(system, row, next.warn, now);
    }
    return open.length > 0 ? new Date(now.getTime() + TurnBudgetJob.EVERY_MS) : null;
  }
}
