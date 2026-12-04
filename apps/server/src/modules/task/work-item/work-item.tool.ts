import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { WORK_ITEM_STAGE } from '../task.tables';
import { AdvanceWorkItemInput, WorkItemIdInput, WorkItemProjectInput } from './work-item.input';
import { WorkItemQuery } from './work-item.query';
import { WorkItemService } from './work-item.service';
import type { ToolWorkItemsView, ToolWorkItemView, WorkItemAdvancedView } from './work-item.view';

// AI 도구가 읽고 넘기는 일감 (docs/운영.md 13.3). 설명 · 칸 설명은 task.tools.ko.json에 적는다.

/** work_items { project_id }: 프로젝트의 열린 일감 */
@Injectable()
export class WorkItemsTool extends BaseTool {
  readonly name = 'work_items';
  readonly scope = Actor.READ_ALL;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { project_id: { type: 'string', format: 'uuid' } },
    required: ['project_id'],
  };

  constructor(private readonly query: WorkItemQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolWorkItemsView> {
    return this.query.forTool(actor, WorkItemProjectInput.from(raw));
  }
}

/** work_item { id }: 하나의 설명 · 완료 조건 · 단계 */
@Injectable()
export class WorkItemTool extends BaseTool {
  readonly name = 'work_item';
  readonly scope = Actor.READ_ALL;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { id: { type: 'string', format: 'uuid' } },
    required: ['id'],
  };

  constructor(private readonly query: WorkItemQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolWorkItemView> {
    return this.query.oneForTool(actor, WorkItemIdInput.from(raw));
  }
}

/** work_item_advance: 단계를 넘긴다 (그 작업의 프로젝트 일감만, 배포는 승인 뒤) */
@Injectable()
export class WorkItemAdvanceTool extends BaseTool {
  readonly name = 'work_item_advance';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: { type: 'string', minLength: 1, maxLength: 100 },
      work_item_id: { type: 'string', format: 'uuid' },
      stages: { type: 'array', items: { type: 'string', enum: WORK_ITEM_STAGE }, maxItems: 7 },
      to: { type: 'string', enum: WORK_ITEM_STAGE },
      done: { type: 'boolean' },
      note: { type: 'string', maxLength: 500 },
    },
    required: ['request_id', 'work_item_id'],
  };

  constructor(private readonly service: WorkItemService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<WorkItemAdvancedView> {
    return this.service.advance(actor, AdvanceWorkItemInput.from(raw));
  }
}
