import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { AppFeatureEditInput } from './app-feature.input';
import { AppFeatureQuery } from './app-feature.query';
import { AppFeatureService } from './app-feature.service';
import type {
  AppFeatureListView,
  AppFeatureRevisionsView,
  AppFeatureView,
} from './app-feature.view';
import { AppNoteIdInput, AppNoteStateInput } from './app-note.input';

// 컴퓨터 › 사용법의 기능 카드 (V5c 2026-12-24, docs/허브.md 5z-2장): 보기 · 고치기 · 끄기 · 고정. 관리자만
@Controller('api/app-features')
export class AppFeatureController {
  constructor(
    private readonly query: AppFeatureQuery,
    private readonly service: AppFeatureService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<AppFeatureListView> {
    return this.query.list(actor);
  }

  @Get(':id/revisions')
  revisions(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<AppFeatureRevisionsView> {
    return this.query.revisions(actor, AppNoteIdInput.from(id).id);
  }

  @Put(':id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppFeatureView> {
    return this.service.edit(actor, AppFeatureEditInput.from(id, body));
  }

  @Post(':id/state')
  @HttpCode(200)
  state(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppFeatureView> {
    return this.service.setState(actor, AppNoteStateInput.from(id, body));
  }
}
