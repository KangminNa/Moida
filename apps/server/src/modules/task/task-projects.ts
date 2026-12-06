import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SettingKinds } from '../platform';
import { ProjectController } from './project/project.api';
import { ProjectQuery } from './project/project.query';
import { ProjectService } from './project/project.service';
import { ProjectActivityQuery } from './project/project-activity.query';
import { ProjectBoardQuery } from './project/project-board.query';
import { ProjectMapEdit } from './project/project-map-edit';

// 프로젝트 (docs/운영.md 13.2, P1)를 모듈에 잇는다 (task.module이 길어지지 않게 TaskProfile처럼 따로):
// 관리자의 콘솔(api/projects), AI의 읽기(MCP projects · project),
// 프로젝트 대화의 일에 지도 싣기(JobService → next_jobs의 project)
@Injectable()
export class TaskProjects implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskProjects,
    ProjectQuery,
    ProjectBoardQuery,
    ProjectActivityQuery,
    ProjectService,
  ] as const;
  static readonly CONTROLLERS = [ProjectController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: ProjectQuery,
    private readonly projects: ProjectService,
  ) {}

  onModuleInit(): void {
    // 프로젝트 지도의 설정 바꾸기 (P2): 관리자가 손으로 고친 지도는 제안 → 승인 뒤 반영
    this.kinds.register({
      ...ProjectMapEdit.SETTING,
      read: (a) => this.query.mapSettings(a),
      current: (a, c) => this.query.mapNow(a, c.targetId),
      rehearse: (a, c) => this.projects.rehearseSetting(a, c),
      apply: (a, c) => this.projects.applySetting(a, c),
    });
  }
}
