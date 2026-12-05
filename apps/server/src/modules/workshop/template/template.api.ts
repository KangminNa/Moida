import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { type Actor, CurrentActor, SameSiteGuard, VersionInput } from '../../platform';
import { RoomIdInput } from '../room/room.input';
import {
  RoomTemplatesInput,
  TemplateArchiveInput,
  TemplateCreateInput,
  TemplateIdInput,
  TemplateVersionInput,
} from './template.input';
import { TemplateQuery } from './template.query';
import { TemplateService } from './template.service';
import type { RoomTemplatesView, TemplateDetailView, TemplateListView } from './template.view';

// 템플릿 (작업장 W4a, docs/작업장.md 15.1). 모두 관리자만 (Service · Query 첫 줄)
//   GET  api/templates                            → 목록 (마지막 버전 · 기다리는 제안 수)
//   POST api/templates                            { requestId, kind, name, projectId?, guide?, rules?, html?, css?, width?, height? } → 템플릿
//   GET  api/templates/:id                        → 템플릿 · 버전들 · 제안들
//   POST api/templates/:id/versions               { baseN, guide?, rules?, html?, css?, width?, height?, note? } → 템플릿. 낡은 baseN 409 template_moved
//   POST api/templates/:id/archive                { version, archived } → 템플릿
//   GET  api/rooms/:id/templates                  → 작업이 고른 템플릿
//   PUT  api/rooms/:id/templates                  { templateIds } (세 개까지) → 작업이 고른 템플릿
//   POST api/template-proposals/:id/accept|reject { version } → 템플릿. 받기는 템플릿이 그사이 바뀌었으면 409 template_moved
@Controller('api')
@UseGuards(SameSiteGuard)
export class TemplateController {
  constructor(
    private readonly query: TemplateQuery,
    private readonly service: TemplateService,
  ) {}

  @Get('templates')
  list(@CurrentActor() actor: Actor): Promise<TemplateListView> {
    return this.query.list(actor);
  }

  @Post('templates')
  create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<TemplateDetailView> {
    return this.service.create(actor, TemplateCreateInput.from(body));
  }

  @Get('templates/:id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<TemplateDetailView> {
    return this.query.one(actor, TemplateIdInput.from(id).id);
  }

  @Post('templates/:id/versions')
  @HttpCode(200)
  addVersion(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemplateDetailView> {
    return this.service.addVersion(actor, TemplateVersionInput.from(id, body));
  }

  @Post('templates/:id/archive')
  @HttpCode(200)
  archive(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemplateDetailView> {
    return this.service.archive(actor, TemplateArchiveInput.from(id, body));
  }

  @Get('rooms/:id/templates')
  forRoom(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<RoomTemplatesView> {
    return this.query.forRoom(actor, RoomIdInput.from(id).id);
  }

  @Put('rooms/:id/templates')
  pick(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RoomTemplatesView> {
    return this.service.pick(actor, RoomTemplatesInput.from(id, body));
  }

  @Post('template-proposals/:id/accept')
  @HttpCode(200)
  accept(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemplateDetailView> {
    return this.service.decide(actor, VersionInput.from(id, body), true);
  }

  @Post('template-proposals/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TemplateDetailView> {
    return this.service.decide(actor, VersionInput.from(id, body), false);
  }
}
