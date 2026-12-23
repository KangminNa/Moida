import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent } from '../../platform';
import { CheckService } from './check.service';

// 후보가 모두 끝났거나 사람이 다시 돌리라고 했다 (O4c, docs/허브.md 5u). 골랐거나 그만뒀으면 workspaceIds가 비어 온다: 돌던 것을 멈춘다
@Injectable()
export class CheckHandler extends BaseHandler {
  static readonly TOPIC = 'task.workspace.check';

  constructor(private readonly checks: CheckService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const batchId = event.text('batchId');
    const parentId = event.text('parentId');
    const { workspaceIds: ids } = event.data;
    if (batchId === null || parentId === null || !Array.isArray(ids)) return;
    const workspaceIds = ids.filter((id): id is string => typeof id === 'string');
    await this.checks.start(event.spaceId, { batchId, parentId, workspaceIds });
  }
}
