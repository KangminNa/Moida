import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CalendarFeeds, ProjectRepos, SettingKinds } from '../platform';
import { ProjectController } from './project/project.api';
import { ProjectQuery } from './project/project.query';
import { ProjectService } from './project/project.service';
import { ProjectActivityQuery } from './project/project-activity.query';
import { ProjectBoardQuery } from './project/project-board.query';
import { ProjectMapEdit } from './project/project-map-edit';
import { ProjectRepoLink } from './project/project-repo-link';
import { ProjectRunController } from './project-run/project-run.api';
import { ProjectRunQuery } from './project-run/project-run.query';
import { ProjectRunService } from './project-run/project-run.service';
import { ProjectToolController } from './project-tool/project-tool.api';
import { ProjectToolQuery } from './project-tool/project-tool.query';
import { ProjectToolService } from './project-tool/project-tool.service';
import { ScheduleFeedQuery } from './schedule/schedule-feed.query';

// 프로젝트 (docs/운영.md 13.2, P1)를 모듈에 잇는다 (task.module이 길어지지 않게 TaskProfile처럼 따로):
// 관리자의 콘솔(api/projects), AI의 읽기(MCP projects · project),
// 프로젝트 대화의 일에 지도 싣기(JobService → next_jobs의 project), 기능 패키지의 저장소 잇기(ProjectRepos),
// 프로젝트 도구(api/projects/:id/tools · MCP tool_keep · next_jobs의 project_tools, 2026-12-10 B),
// 끝까지 모드(api/projects/:id/runs · api/project-runs, 2026-12-11), 캘린더에 싣는 시각(CalendarFeeds, 2026-12-11)
@Injectable()
export class TaskProjects implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskProjects,
    ProjectQuery,
    ProjectBoardQuery,
    ProjectActivityQuery,
    ProjectService,
    ProjectToolQuery,
    ProjectToolService,
    ProjectRunQuery,
    ProjectRunService,
    ScheduleFeedQuery,
  ] as const;
  static readonly CONTROLLERS = [
    ProjectController,
    ProjectToolController,
    ProjectRunController,
  ] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: ProjectQuery,
    private readonly projects: ProjectService,
    private readonly repos: ProjectRepos,
    private readonly calendar: CalendarFeeds,
    private readonly feeds: ScheduleFeedQuery,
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
    // 프로젝트에 저장소 잇기 (플러그인 API 0.35, 2026-12-07): code-github가 Moda의 대화에서 찾거나 만든 저장소
    const link = new ProjectRepoLink(this.query);
    this.repos.register({
      here: (actor) => link.here(actor),
      link: (sql, spaceId, projectId, repoId, replace) =>
        link.link(sql, spaceId, projectId, repoId, replace),
    });
    // 캘린더 C1: 자동화의 다음 실행 · 끝까지 모드의 시간 끝을 캘린더 화면 · 아침 알림에
    this.calendar.register({
      feeds: (actor, spaceId, from, to) => this.feeds.feeds(actor, spaceId, from, to),
      spaces: (actor) => this.feeds.spaces(actor),
      brief: (actor, spaceId) => this.feeds.brief(actor, spaceId),
    });
  }
}
