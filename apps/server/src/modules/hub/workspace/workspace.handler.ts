import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { WorkspaceService } from './workspace.service';

// 새 대화가 사본을 청했다 (O2 2026-12-22, docs/허브.md 5n): 줄을 만들고 그 컴퓨터의 앱에 보낸다. 두 번 불려도 하나
@Injectable()
export class WorkspaceHandler extends BaseHandler {
  static readonly TOPIC = 'task.workspace.asked';

  constructor(private readonly workspaces: WorkspaceService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const id = event.text('workspaceId');
    const chatId = event.text('chatId');
    const hubId = event.text('hubId');
    const source = event.text('source');
    const branch = event.text('branch');
    if (id === null || chatId === null || hubId === null || source === null || branch === null)
      return;
    const ask = { id, chatId, hubId, source, branch, from: event.text('from') };
    const remote = { fetch: event.data.fetch === true, repo: event.text('repo') };
    const part = { taskId: event.text('taskId'), parentId: event.text('parentId') };
    await this.workspaces.make(event.spaceId, { ...ask, ...remote, ...part });
  }
}
