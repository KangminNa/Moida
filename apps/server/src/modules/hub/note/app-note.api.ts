import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { AppOutcomeListView } from '../script/script.view';
import {
  AppNoteEditInput,
  AppNoteIdInput,
  AppNoteStateInput,
  AppOutcomeInput,
} from './app-note.input';
import { AppNoteQuery } from './app-note.query';
import { AppNoteService } from './app-note.service';
import type { AppNoteListView, AppNoteRevisionsView, AppNoteView } from './app-note.view';
import { AppOutcomeQuery } from './app-outcome.query';

// 컴퓨터 › 사용법 (V3b 2026-12-22, docs/허브.md 5r장): 보기 · 고치기 · 끄기 · 고정. 관리자만
@Controller('api/app-notes')
export class AppNoteController {
  constructor(
    private readonly query: AppNoteQuery,
    private readonly service: AppNoteService,
    private readonly outcomeQuery: AppOutcomeQuery,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<AppNoteListView> {
    return this.query.list(actor);
  }

  /** 앱 · 사이트마다 화면 일의 성공과 못 끝낸 까닭 (D1c-1) */
  @Get('outcomes')
  outcomes(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<AppOutcomeListView> {
    return this.outcomeQuery.list(actor, AppOutcomeInput.from(query));
  }

  @Get(':id/revisions')
  revisions(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<AppNoteRevisionsView> {
    return this.query.revisions(actor, AppNoteIdInput.from(id).id);
  }

  @Put(':id')
  edit(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppNoteView> {
    return this.service.edit(actor, AppNoteEditInput.from(id, body));
  }

  @Post(':id/state')
  @HttpCode(200)
  state(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppNoteView> {
    return this.service.setState(actor, AppNoteStateInput.from(id, body));
  }
}
