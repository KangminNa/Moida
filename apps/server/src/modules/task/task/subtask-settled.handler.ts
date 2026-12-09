import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { SubtaskService } from './subtask.service';
import { Task } from './task';
import { TaskStates } from './task-states.policy';

// 작업이 끝날 때마다(task.task.changed) 그것이 하위 작업이면 위 작업을 깨울지 본다.
// 위 작업이 하위 작업을 기다리고 있고 형제가 모두 끝났거나 이것이 실패했으면 대기열로 돌린다. 두 번 와도 같다.
@Injectable()
export class SubtaskSettledHandler extends BaseHandler {
  constructor(private readonly tasks: SubtaskService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const taskId = event.text('taskId');
    const status = event.text('status');
    if (taskId === null || status === null || !TaskStates.isFinished(status)) return;
    await this.tasks.settle(new SystemActor(), taskId, status);
  }
}
