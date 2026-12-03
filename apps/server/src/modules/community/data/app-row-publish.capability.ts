import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
  type CapabilityTarget,
} from '../../platform';
import { PublishRowInput } from './app-data.input';
import { AppDataQuery } from './app-data.query';
import { AppRowPublishService } from './app-row-publish.service';
import { AppTable } from './app-table';

// 앱 표 줄의 공개 능력 (2026-12-01 → Moida 2 S1): MCP app_row_publish { request_id, row_id, note? }.
// 대상 버전은 줄의 revision (내용이 바뀔 때마다 DB 트리거가 올린다). 승인되면 runApproved → AppRowPublishService.publishApproved:
// 승인한 버전과 지금 줄의 버전이 다르면 공개하지 않는다 (본 내용만 공개, docs/운영.md 8.1). 이미 공개면 그대로.
// 작업에 묶이지 않은 결재(결과 카드)도 같은 길로 실행된다. 결과를 task에 돌려주지 않는다
@Injectable()
export class AppRowPublishCapability extends BaseCapability<PublishRowInput> {
  readonly name = AppTable.PUBLISH_ACTION;
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = {
    properties: { row_id: { type: 'string', format: 'uuid' } },
    required: ['row_id'],
  };

  constructor(
    private readonly data: AppDataQuery,
    private readonly rows: AppRowPublishService,
  ) {
    super();
  }

  input(raw: unknown): PublishRowInput {
    return PublishRowInput.from(raw);
  }

  override async target(actor: Actor, input: PublishRowInput): Promise<CapabilityTarget> {
    const version = await this.data.assertPublishable(actor, input.rowId);
    return { kind: 'app_row', id: input.rowId, version };
  }

  override async runApproved(actor: ApprovedActor, call: ApprovedCall): Promise<void> {
    await this.rows.publishApproved(actor, call.target.id, call.target.version);
  }
}
