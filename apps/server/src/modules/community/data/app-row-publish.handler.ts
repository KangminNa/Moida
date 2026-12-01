import { Injectable } from '@nestjs/common';
import { ApprovedActor, BaseHandler, type DomainEvent } from '../../platform';
import { ApprovedRowInput } from './app-data.input';
import { AppRowPublishService } from './app-row-publish.service';
import { AppTable } from './app-table';

// 결과 카드에서 승인한 앱 표 줄의 공개 (2026-12-01, 동작 app.row.publish, 대상은 줄 id). 다른 동작의 승인은 넘어간다.
// 두 번 받아도 결과가 같다 (이미 공개면 그대로)
@Injectable()
export class AppRowPublishHandler extends BaseHandler {
  static readonly TOPIC = 'task.approval.granted';

  constructor(private readonly rows: AppRowPublishService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    if (event.data.action !== AppTable.PUBLISH_ACTION) return;
    const req = ApprovedRowInput.from(event.data);
    await this.rows.publishApproved(
      new ApprovedActor(event.spaceId, req.decidedBy, req.approvalId, AppTable.PUBLISH_ACTION),
      req.rowId,
    );
  }
}
