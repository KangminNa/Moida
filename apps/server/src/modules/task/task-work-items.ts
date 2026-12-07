import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, SettingKinds } from '../platform';
import { ProjectWorkItemController, WorkItemController } from './work-item/work-item.api';
import { WorkItemQuery } from './work-item/work-item.query';
import { WorkItemService } from './work-item/work-item.service';
import { WorkItemRequestedHandler } from './work-item/work-item-requested.handler';
import { WorkItemShip } from './work-item/work-item-ship';
import { WorkItemSpecQuery } from './work-item/work-item-spec.query';
import { WorkItemSpecService } from './work-item/work-item-spec.service';
import { WorkItemSpecEdit } from './work-item/work-item-spec-edit';

// 일감 (docs/운영.md 13.3, P3)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskProjects처럼 따로):
// 관리자의 콘솔(api/projects/:id/work-items · api/work-items), AI의 읽기 · 단계 넘기기(MCP는 task-tools),
// 배포 단계의 승인(설정 work_item ship), 설계서(P8, 설정 work_item_spec), 일에 일감 싣기(JobService → next_jobs의 work_item)
@Injectable()
export class TaskWorkItems implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskWorkItems,
    WorkItemQuery,
    WorkItemService,
    WorkItemRequestedHandler,
    WorkItemSpecQuery,
    WorkItemSpecService,
  ] as const;
  static readonly CONTROLLERS = [ProjectWorkItemController, WorkItemController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: WorkItemQuery,
    private readonly items: WorkItemService,
    private readonly workers: CoreWorkers,
    private readonly requested: WorkItemRequestedHandler,
    private readonly specQuery: WorkItemSpecQuery,
    private readonly specs: WorkItemSpecService,
  ) {}

  onModuleInit(): void {
    // 코드 작업이 열리면 (C): workshop의 요청으로 그 작업의 일감 하나
    this.workers.on(WorkItemRequestedHandler.TOPIC, this.requested);
    // 배포(ship)는 관리자 승인 뒤 (원칙 7): work_item_advance가 올린 제안을 승인하면 단계를 넘긴다
    this.kinds.register({
      ...WorkItemShip.SETTING,
      read: (a) => this.query.settings(a),
      current: (a, c) => this.query.now(a, c.targetId),
      rehearse: (a, c) => this.items.rehearseSetting(a, c),
      apply: (a, c) => this.items.applySetting(a, c),
    });
    // 설계서 (P8): 관리자 판 위의 Moda 판은 work_item_spec이 올린 이 제안을 승인한 뒤에 쌓인다 (원칙 3)
    this.kinds.register({
      ...WorkItemSpecEdit.SETTING,
      read: (a) => this.specQuery.settings(a),
      current: (a, c) => this.specQuery.now(a, c.targetId),
      rehearse: (a, c) => this.specs.rehearseSetting(a, c),
      apply: (a, c) => this.specs.applySetting(a, c),
    });
  }
}
