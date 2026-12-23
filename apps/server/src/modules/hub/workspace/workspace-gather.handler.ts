import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { WorkspaceService } from './workspace.service';

// 나눈 일이 끝나 모을 때가 됐다 (O4a 2026-12-23, docs/허브.md 5s): 그 사본을 세션의 사본에 합치라고 앱에 보낸다. 두 번 불려도 하나
@Injectable()
export class WorkspaceGatherHandler extends BaseHandler {
  static readonly TOPIC = 'task.workspace.gather';

  constructor(private readonly workspaces: WorkspaceService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const id = event.text('workspaceId');
    if (id !== null) await this.workspaces.gather(event.spaceId, id, event.data.check === true);
  }
}
