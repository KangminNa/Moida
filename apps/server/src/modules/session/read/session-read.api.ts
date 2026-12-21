import { Controller, Get, Param, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import {
  SessionFindInput,
  SessionOutlineInput,
  SessionReadInput,
  SessionTrailInput,
} from './session-read.input';
import { SessionReadQuery } from './session-read.query';
import type {
  SessionFindView,
  SessionLinesView,
  SessionOutlineView,
  SessionTrailView,
} from './session-read.view';
import { SessionTurnQuery } from './session-turn.query';

// 세션 화면 (S1f 2026-12-16, docs/세션.md 8장): 주인이 모인 세션을 찾고 · 하나의 목차를 보고 · 줄을 200개씩 읽는다.
// Moda의 당겨 읽기 도구와 같은 Query다. 정리본 줄만 보이고 원본을 내려받는 길 · 지우는 길은 없다
@Controller('api/sessions')
export class SessionReadController {
  constructor(
    private readonly query: SessionReadQuery,
    private readonly turns: SessionTurnQuery,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<SessionFindView> {
    return this.query.find(actor, SessionFindInput.fromQuery(query));
  }

  /** 대상 하나의 이력 (C1): ?target=file:turns.ts&verb=&since= */
  @Get('trail')
  trail(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<SessionTrailView> {
    return this.turns.trail(actor, SessionTrailInput.fromQuery(query));
  }

  @Get(':id')
  outline(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<SessionOutlineView> {
    return this.query.outline(actor, SessionOutlineInput.fromParam(id));
  }

  @Get(':id/lines')
  lines(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query() query: unknown,
  ): Promise<SessionLinesView> {
    return this.query.read(actor, SessionReadInput.fromQuery(id, query));
  }
}
