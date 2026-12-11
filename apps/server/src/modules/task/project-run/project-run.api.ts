import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ProjectIdInput } from '../project/project.input';
import { ProjectRunIdInput, ProjectRunStartInput, ProjectRunStopInput } from './project-run.input';
import { ProjectRunQuery } from './project-run.query';
import { ProjectRunService } from './project-run.service';
import type { ProjectRunDetailView, ProjectRunListView, ProjectRunView } from './project-run.view';

// 끝까지 모드 API (2026-12-11, 관리자만, docs/API설계.md)
//   POST api/projects/:id/runs        { requestId, goal, done, budget? } → 시작 (대화를 연다)
//   GET  api/projects/:id/runs        → 최근 20개
//   GET  api/project-runs/:id         → 하나와 회차마다 따진 결과
//   POST api/project-runs/:id/stop    { version } → 그만
@Controller('api')
export class ProjectRunController {
  constructor(
    private readonly query: ProjectRunQuery,
    private readonly service: ProjectRunService,
  ) {}

  @Post('projects/:id/runs')
  start(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectRunView> {
    return this.service.start(actor, ProjectRunStartInput.from(id, body));
  }

  @Get('projects/:id/runs')
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectRunListView> {
    return this.query.list(actor, ProjectIdInput.from({ id }).id);
  }

  @Get('project-runs/:id')
  detail(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectRunDetailView> {
    return this.query.detail(actor, ProjectRunIdInput.from(id).id);
  }

  @Post('project-runs/:id/stop')
  @HttpCode(200)
  stop(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ProjectRunView> {
    return this.service.stop(actor, ProjectRunStopInput.from(id, body));
  }
}
