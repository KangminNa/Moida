import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { WorkspaceService } from './workspace.service';

// 고르지 않은 후보 (O4b 2026-12-23, docs/허브.md 5t): 그 사본의 남은 변경을 브랜치에 커밋하고 폴더를 치우라고 앱에 보낸다. 두 번 불려도 하나
@Injectable()
export class WorkspaceCloseHandler extends BaseHandler {
  static readonly TOPIC = 'task.workspace.close';

  constructor(private readonly workspaces: WorkspaceService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const id = event.text('workspaceId');
    if (id !== null) await this.workspaces.close(event.spaceId, id);
  }
}
