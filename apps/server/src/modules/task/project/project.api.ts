import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import {
  CreateProjectInput,
  ProjectIdInput,
  RequestProjectMapInput,
  UpdateProjectInput,
} from './project.input';
import { ProjectQuery } from './project.query';
import { ProjectService } from './project.service';
import type { ProjectListView, ProjectView } from './project.view';
import { ProjectActivityQuery } from './project-activity.query';
import type { ProjectActivityView } from './project-activity.view';
import { ProjectBoardQuery } from './project-board.query';
import type { ProjectAutomationsView, ProjectOverviewView } from './project-board.view';

// 프로젝트 API (docs/운영.md 13.2, 관리자만). Input 만들기 → Service·Query 메서드 하나 → View.
// 만들거나 고친 뒤에는 하나를 돌려주고, 화면은 그 version으로 다음 변경을 보낸다. DELETE는 보관이다 (지우지 않는다)
@Controller('api/projects')
export class ProjectController {
  constructor(
    private readonly query: ProjectQuery,
    private readonly service: ProjectService,
    private readonly board: ProjectBoardQuery,
    private readonly activities: ProjectActivityQuery,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<ProjectListView> {
    return this.query.list(actor);
  }

  @Post()
  async create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ProjectView> {
    return (await this.service.create(actor, CreateProjectInput.from(body))).view();
  }

  @Get(':id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectView> {
    return this.query.one(actor, ProjectIdInput.from({ id }));
  }

  /** 이 프로젝트 · 그 작업에 건 스케줄과 모듈의 반복 작업 (C) */
  @Get(':id/automations')
  automations(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<ProjectAutomationsView> {
    return this.board.automations(actor, ProjectIdInput.from({ id }));
  }

  /** 돌고 있음 · 지켜보는 중 · 사람 기다림 · 자동화 수 (C) */
  @Get(':id/overview')
  overview(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectOverviewView> {
    return this.board.overview(actor, ProjectIdInput.from({ id }));
  }

  /** 작업마다 지금: 도는 일 · 마지막 소식 · 계획 · 기다리는 승인 (콘솔 K2a) */
  @Get(':id/activity')
  activity(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectActivityView> {
    return this.activities.activity(actor, ProjectIdInput.from({ id }));
  }

  @Patch(':id')
  async update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectView> {
    return (await this.service.update(actor, UpdateProjectInput.from(id, body))).view();
  }

  /** 지도 만들기: 설계 에이전트가 저장소를 읽어 AGENTS.md를 PR로 올리고 지도를 남긴다 */
  @Post(':id/map')
  async requestMap(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectView> {
    return (await this.service.requestMap(actor, RequestProjectMapInput.from(id, body))).view();
  }

  @Delete(':id')
  async archive(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectView> {
    return (await this.service.archive(actor, VersionInput.from(id, body))).view();
  }
}
