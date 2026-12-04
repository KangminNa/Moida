import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { RunNowInput } from './loop.input';
import { LoopQuery } from './loop.query';
import { LoopService } from './loop.service';
import type { LoopBoardView, LoopRunView } from './loop.view';

// 발전 루프 (콘솔 › 검색 › 성적, docs/검색.md 13c). 관리자만 (Service · Query 첫 줄에서 확인)
@Controller('api/search/loop')
export class LoopController {
  constructor(
    private readonly query: LoopQuery,
    private readonly service: LoopService,
  ) {}

  /** 지난 7일 지표 · 루프 일 */
  @Get()
  board(@CurrentActor() actor: Actor): Promise<LoopBoardView> {
    return this.query.board(actor);
  }

  /** 지금 돌리기 { kind: judge | tune } */
  @Post('run')
  @HttpCode(201)
  run(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<LoopRunView> {
    return this.service.runNow(actor, RunNowInput.from(body));
  }
}
