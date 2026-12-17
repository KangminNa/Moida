import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubIdInput, HubPauseInput, HubProcStopInput, HubRenameInput } from './hub.input';
import { HubQuery } from './hub.query';
import { HubService } from './hub.service';
import type { HubListView, HubView } from './hub.view';

// 컴퓨터 (H1 2026-12-17, 독 H1d): 허브 목록 · 하나 · 이름 · 멈춤 · 모두 멈추기. 관리자만 (읽기는 Moda도)
@Controller('api/hubs')
export class HubController {
  constructor(
    private readonly query: HubQuery,
    private readonly service: HubService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<HubListView> {
    return this.query.list(actor);
  }

  /** 모두 멈추기 (H1d) */
  @Post('pause-all')
  @HttpCode(200)
  pauseAll(@CurrentActor() actor: Actor): Promise<HubListView> {
    return this.service.pauseAll(actor);
  }

  @Get(':id')
  one(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.query.one(actor, HubIdInput.from(id).hubId);
  }

  @Patch(':id')
  rename(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.rename(actor, HubRenameInput.from(id, body));
  }

  @Post(':id/pause')
  @HttpCode(200)
  pause(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.pause(actor, HubPauseInput.from(id, body));
  }

  /** 오래 도는 명령 멈추기 (H3b) */
  @Post(':id/procs/:procId/stop')
  @HttpCode(200)
  stopProc(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Param('procId') procId: string,
  ): Promise<HubView> {
    return this.service.stopProc(actor, HubProcStopInput.from(id, procId));
  }
}
