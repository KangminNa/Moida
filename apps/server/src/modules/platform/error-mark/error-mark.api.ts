import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { CurrentActor } from '../http/current-actor';
import { ErrorMarksInput, SettleErrorMarkInput } from './error-mark.input';
import { ErrorMarkQuery } from './error-mark.query';
import { ErrorMarkService } from './error-mark.service';
import type { ErrorMarkListView, ErrorMarkView } from './error-mark.view';

// 모은 오류 (설정 › 일 › 오류, 스스로 고치기 2026-12-12). 관리자만 (Query · Service 첫 줄에서 확인)
@Controller('api/error-marks')
export class ErrorMarkController {
  constructor(
    private readonly query: ErrorMarkQuery,
    private readonly service: ErrorMarkService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<ErrorMarkListView> {
    return this.query.list(actor, ErrorMarksInput.from(query));
  }

  @Post(':id/settle')
  @HttpCode(200)
  settle(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ErrorMarkView> {
    return this.service.settle(actor, SettleErrorMarkInput.from(body, id));
  }
}
