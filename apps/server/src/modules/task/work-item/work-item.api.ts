import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import {
  CreateWorkItemInput,
  PickDesignInput,
  UpdateWorkItemInput,
  WorkItemIdInput,
  WorkItemProjectInput,
} from './work-item.input';
import { WorkItemQuery } from './work-item.query';
import { WorkItemService } from './work-item.service';
import type {
  WorkItemDetailView,
  WorkItemListView,
  WorkItemSpecListView,
  WorkItemSpecView,
  WorkItemView,
} from './work-item.view';
import { PostWorkItemSpecInput } from './work-item-spec.input';
import { WorkItemSpecQuery } from './work-item-spec.query';
import { WorkItemSpecService } from './work-item-spec.service';

// 일감 API (docs/운영.md 13.3, 관리자만). Input 만들기 → Service·Query 메서드 하나 → View.
// 지우지 않는다: 그만두면 status dropped

@Controller('api/projects/:projectId/work-items')
export class ProjectWorkItemController {
  constructor(
    private readonly query: WorkItemQuery,
    private readonly service: WorkItemService,
  ) {}

  @Get()
  list(
    @CurrentActor() actor: Actor,
    @Param('projectId') projectId: string,
  ): Promise<WorkItemListView> {
    return this.query.list(actor, WorkItemProjectInput.from({ project_id: projectId }));
  }

  @Post()
  async create(
    @CurrentActor() actor: Actor,
    @Param('projectId') projectId: string,
    @Body() body: unknown,
  ): Promise<WorkItemView> {
    return (await this.service.create(actor, CreateWorkItemInput.from(projectId, body))).view();
  }
}

@Controller('api/work-items')
export class WorkItemController {
  constructor(
    private readonly query: WorkItemQuery,
    private readonly service: WorkItemService,
    private readonly specQuery: WorkItemSpecQuery,
    private readonly specs: WorkItemSpecService,
  ) {}

  @Get(':id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkItemDetailView> {
    return this.query.one(actor, WorkItemIdInput.from({ id }));
  }

  @Patch(':id')
  async update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WorkItemView> {
    return (await this.service.update(actor, UpdateWorkItemInput.from(id, body))).view();
  }

  /** 시안 고르기 카드에서 고른 시안 (P4): 디자인 단계였으면 다음 단계로 */
  @Post(':id/design')
  async pickDesign(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WorkItemView> {
    return (await this.service.pickDesign(actor, PickDesignInput.from(id, body))).view();
  }

  /** 설계서의 판들 (P8, 최근 것부터) */
  @Get(':id/specs')
  specList(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<WorkItemSpecListView> {
    return this.specQuery.list(actor, WorkItemIdInput.from({ id }));
  }

  /** 관리자가 쓴 설계서의 새 판: 그 뒤 Moda의 판은 제안으로 올라온다 (원칙 3) */
  @Post(':id/specs')
  writeSpec(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<WorkItemSpecView> {
    return this.specs.post(actor, PostWorkItemSpecInput.from(id, body));
  }
}
