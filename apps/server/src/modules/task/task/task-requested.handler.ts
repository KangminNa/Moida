import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { CreateTaskInput } from './task.input';
import { TaskService } from './task.service';

// 어느 모듈이든 task.task.requested 이벤트로 일을 요청한다. 내용의 requestId로 작업은 하나만 생긴다.
// parentId가 있으면 요청한 작업 아래에 붙는다 (TaskParent: 그 대화로 진행 · 승인이 오고, 끝나면 위 작업이 결과를 받는다).
@Injectable()
export class TaskRequestedHandler extends BaseHandler {
  constructor(private readonly tasks: TaskService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.tasks.request(
      new SystemActor(),
      event.spaceId,
      CreateTaskInput.requested(event.data),
    );
  }
}
