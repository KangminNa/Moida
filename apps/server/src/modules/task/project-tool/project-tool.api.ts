import { Body, Controller, Delete, Get, Param } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ProjectIdInput } from '../project/project.input';
import { ProjectToolRef, RemoveToolInput } from './project-tool.input';
import { ProjectToolQuery } from './project-tool.query';
import { ProjectToolService } from './project-tool.service';
import type {
  ProjectToolDetailView,
  ProjectToolListView,
  ProjectToolView,
} from './project-tool.view';

// 프로젝트 도구 API (2026-12-10 맡기면 끝까지 B, 관리자만): 에이전트가 남긴 도구를 보고 지운다
@Controller('api/projects/:id/tools')
export class ProjectToolController {
  constructor(
    private readonly query: ProjectToolQuery,
    private readonly service: ProjectToolService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ProjectToolListView> {
    return this.query.list(actor, ProjectIdInput.from({ id }).id);
  }

  @Get(':toolId')
  detail(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('toolId') toolId: string,
  ): Promise<ProjectToolDetailView> {
    return this.query.detail(actor, ProjectToolRef.from(id, toolId));
  }

  @Delete(':toolId')
  async remove(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('toolId') toolId: string,
    @Body() body: unknown,
  ): Promise<ProjectToolView> {
    return (await this.service.remove(actor, RemoveToolInput.from(id, toolId, body))).view();
  }
}
