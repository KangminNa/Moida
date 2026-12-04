import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { JudgmentKeyInput, OwnerJudgmentInput } from './judgment.input';
import { JudgmentQuery } from './judgment.query';
import { JudgmentService } from './judgment.service';
import type { JudgedKeysView, JudgedKeyView, JudgmentsSavedView } from './judgment.view';

// 판정 (콘솔 › 검색 › 판정, docs/검색.md 13c). 관리자만 (Service · Query 첫 줄에서 확인)
@Controller('api/search/judgments')
export class JudgmentController {
  constructor(
    private readonly query: JudgmentQuery,
    private readonly service: JudgmentService,
  ) {}

  /** 판정할 만한 질문 목록 (지난 30일) */
  @Get()
  keys(@CurrentActor() actor: Actor): Promise<JudgedKeysView> {
    return this.query.keys(actor);
  }

  /** 질문 하나 ?key=: 마지막 모집단의 위 10장과 AI · 내 판정 */
  @Get('key')
  forKey(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<JudgedKeyView> {
    return this.query.forKey(actor, JudgmentKeyInput.from(raw));
  }

  /** 내 판정 { key, cardId, grade } */
  @Post()
  save(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<JudgmentsSavedView> {
    return this.service.saveByOwner(actor, OwnerJudgmentInput.from(body));
  }
}
