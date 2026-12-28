import { Controller, Get, Param, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import {
  SessionFindInput,
  SessionOutlineInput,
  SessionReadInput,
  SessionSourceInput,
  SessionTrailInput,
} from './session-read.input';
import { SessionReadQuery } from './session-read.query';
import type {
  SessionFindView,
  SessionFoldersView,
  SessionLinesView,
  SessionOutlineView,
  SessionSourceView,
  SessionTrailView,
} from './session-read.view';
import { SessionTurnQuery } from './session-turn.query';

// 세션 화면 (S1f 2026-12-16, docs/세션.md 8장): 로그인한 사람이 팀의 세션을 찾고 · 하나의 목차를 보고 · 줄을 200개씩 읽는다.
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

  /** 모인 세션의 수와 폴더 (O5a): 첫 초대 전에 팀에 무엇이 보일지. 관리자만 */
  @Get('folders')
  folders(@CurrentActor() actor: Actor): Promise<SessionFoldersView> {
    return this.query.folders(actor);
  }

  /** 도구가 붙인 세션 번호로 모인 세션 찾기 (직접 연 세션, 허브.md 5p-4): ?tool=&session= → { id } (아직 없으면 null) */
  @Get('source')
  source(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<SessionSourceView> {
    return this.query.source(actor, SessionSourceInput.fromQuery(query));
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
