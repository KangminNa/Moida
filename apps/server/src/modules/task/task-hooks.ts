import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SettingKinds } from '../platform';
import { HookController, ProjectHookController } from './hook/hook.api';
import { HookQuery } from './hook/hook.query';
import { HookService } from './hook/hook.service';
import { HookEdit } from './hook/hook-edit';

// 에이전트 훅 (docs/운영.md D28 · 13.5 P5)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskProjects처럼 따로):
// 관리자의 콘솔(api/hooks · api/projects/:id/hooks), 에이전트의 제안(설정 hooks), 러너의 저장소 훅 알리기(MCP는 task-tools),
// 일에 훅 싣기(JobService → next_jobs의 hooks), before_tool 판단(mcp 입구가 HookService.gate를 부른다)
@Injectable()
export class TaskHooks implements OnModuleInit {
  static readonly PROVIDERS = [TaskHooks, HookQuery, HookService] as const;
  static readonly CONTROLLERS = [HookController, ProjectHookController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: HookQuery,
    private readonly hooks: HookService,
  ) {}

  onModuleInit(): void {
    this.kinds.register({
      ...HookEdit.SETTING,
      read: (a) => this.query.settings(a),
      current: (a, c) => this.query.settingNow(a, c.targetName),
      rehearse: (a, c) => this.hooks.rehearseSetting(a, c),
      apply: (a, c) => this.hooks.applySetting(a, c),
    });
  }
}
