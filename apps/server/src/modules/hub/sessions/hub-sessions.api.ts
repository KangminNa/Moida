import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubSessionsAutoInput, HubSessionsIdInput } from './hub-sessions.input';
import { HubSessionsQuery } from './hub-sessions.query';
import { HubSessionsService } from './hub-sessions.service';
import type { HubSessionsView } from './hub-sessions.view';

// 그 컴퓨터의 세션 가져오기 (L1 2026-12-20, 웹 컴퓨터 칸의 세션 탭). 관리자만, 꺼진 컴퓨터에 보내기는 409 offline
@Controller('api/hubs')
export class HubSessionsController {
  constructor(
    private readonly service: HubSessionsService,
    private readonly query: HubSessionsQuery,
  ) {}

  @Get(':id/sessions')
  view(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubSessionsView> {
    return this.query.view(actor, HubSessionsIdInput.from(id).hubId);
  }

  @Post(':id/sessions/auto')
  @HttpCode(200)
  auto(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubSessionsView> {
    return this.service.auto(actor, HubSessionsAutoInput.from(id, body));
  }

  @Post(':id/sessions/import')
  @HttpCode(200)
  importNow(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubSessionsView> {
    return this.service.importNow(actor, HubSessionsIdInput.from(id).hubId);
  }
}
