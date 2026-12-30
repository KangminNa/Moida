import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Arrivals, ChatFollows, ChatTargets, ProjectRepos, SettingKinds } from '../platform';
import { ChatPullFix } from './chat/chat-pull-fix';
import { ChatReadQuery } from './chat/chat-read.query';
import { ChatTakenQuery } from './chat/chat-taken.query';
import { ProjectController } from './project/project.api';
import { ProjectQuery } from './project/project.query';
import { ProjectService } from './project/project.service';
import { ProjectBoardQuery } from './project/project-board.query';
import { ProjectMapEdit } from './project/project-map-edit';
import { ProjectRepoLink } from './project/project-repo-link';
import { ArrivalTurns } from './schedule/arrival-turns';
import { SkillQuery } from './skill/skill.query';

// 프로젝트 (docs/운영.md 13.2, P1)를 모듈에 잇는다 (task.module이 길어지지 않게 TaskProfile처럼 따로):
// 관리자의 콘솔(api/projects), AI의 읽기(MCP projects · project),
// 프로젝트 대화의 일에 지도 싣기(JobService → next_jobs의 project), 기능 패키지의 저장소 잇기(ProjectRepos)
@Injectable()
export class TaskProjects implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskProjects,
    ProjectQuery,
    ProjectBoardQuery,
    ProjectService,
  ] as const;
  static readonly CONTROLLERS = [ProjectController] as const;

  constructor(
    private readonly kinds: SettingKinds,
    private readonly query: ProjectQuery,
    private readonly projects: ProjectService,
    private readonly repos: ProjectRepos,
    private readonly targets: ChatTargets,
    private readonly chatRead: ChatReadQuery,
    private readonly taken: ChatTakenQuery,
    private readonly follows: ChatFollows,
    private readonly arrivals: Arrivals,
    private readonly skills: SkillQuery,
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
      open: (sql, spaceId, name, repoId) => link.open(sql, spaceId, name, repoId),
    });
    // PR의 CI 실패(O6a)와 리뷰 의견(O6b)을 그 PR을 연 세션에서 이어 고치기 (플러그인 API 0.41)
    const turns = new ChatPullFix(this.skills);
    this.follows.registerTurns(turns);
    // 켜 둔 사이트에 새것이 오면 그 대화에서 정리하기 (docs/허브.md 8p장)
    this.arrivals.register(new ArrivalTurns(turns));
    // 대화의 대상 컴퓨터 (T3 2026-12-18): hub_run이 작업 토큰의 대화가 고른 컴퓨터를 묻는다. 프로젝트의 here처럼 "지금 자리"
    // 앱의 로컬 MCP 기록(M3)을 받기 전에 hub가 그 일이 도는 곳을 묻는다
    this.targets.register({
      of: (actor) => this.chatRead.targetOf(actor),
      hostOf: (spaceId, taskId) => this.chatRead.hostOf(spaceId, taskId),
      busy: (spaceId, chatId) => this.chatRead.busy(spaceId, chatId),
      workingIn: (spaceId, hubId) => this.chatRead.workingIn(spaceId, hubId),
      takenBy: (spaceId, chatId) => this.taken.sources(spaceId, chatId),
      rivalOf: (spaceId, taskId) => this.chatRead.rivalOf(spaceId, taskId),
    });
  }
}
