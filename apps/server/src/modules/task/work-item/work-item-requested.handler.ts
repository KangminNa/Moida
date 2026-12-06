import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { WorkItemRequestedInput } from './work-item.input';
import { WorkItemService } from './work-item.service';

// 코드 작업이 열리면 그 프로젝트의 일감 하나 (C, docs/작업장.md 17.3). workshop이 task.work_item.requested로 요청한다.
// 작업마다 하나라 두 번 받아도 같다
@Injectable()
export class WorkItemRequestedHandler extends BaseHandler {
  static readonly TOPIC = 'task.work_item.requested';

  constructor(private readonly items: WorkItemService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.items.openForRoom(
      new SystemActor(),
      event.spaceId,
      WorkItemRequestedInput.from(event.data),
    );
  }
}
