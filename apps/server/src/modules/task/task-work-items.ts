import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, SettingKinds } from '../platform';
import { ProjectWorkItemController, WorkItemController } from './work-item/work-item.api';
import { WorkItemQuery } from './work-item/work-item.query';
import { WorkItemService } from './work-item/work-item.service';
import { WorkItemRequestedHandler } from './work-item/work-item-requested.handler';
import { WorkItemShip } from './work-item/work-item-ship';

// 일감 (docs/운영.md 13.3, P3)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskProjects처럼 따로):
// 관리자의 콘솔(api/projects/:id/work-items · api/work-items), AI의 읽기 · 단계 넘기기(MCP는 task-tools),
// 배포 단계의 승인(설정 work_item ship), 일에 일감 싣기(JobService → next_jobs의 work_item)
@Injectable()
export class TaskWorkItems implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskWorkItems,
    WorkItemQuery,
    WorkItemService,
    WorkItemRequestedHandler,
  ] as const;
  static readonly CONTROLLERS = [ProjectWorkItemController, WorkItemController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: WorkItemQuery,
    private readonly items: WorkItemService,
    private readonly workers: CoreWorkers,
    private readonly requested: WorkItemRequestedHandler,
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
  }
}
