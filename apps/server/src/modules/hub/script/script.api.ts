import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ScriptIdInput, ScriptListInput } from './script.input';
import { ScriptQuery } from './script.query';
import { ScriptService } from './script.service';
import type { ScriptDetailView, ScriptListView, ScriptView } from './script.view';

// 허브의 스크립트 (H1 2026-12-17): 최근 것 · 하나의 계획과 사건 · 멈추기. 관리자만
@Controller('api')
export class ScriptController {
  constructor(
    private readonly query: ScriptQuery,
    private readonly service: ScriptService,
  ) {}

  @Get('hubs/:id/scripts')
  recent(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ScriptListView> {
    return this.query.recent(actor, ScriptListInput.from(id));
  }

  @Get('hub-scripts/:id')
  detail(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ScriptDetailView> {
    return this.query.detail(actor, ScriptIdInput.from(id));
  }

  @Post('hub-scripts/:id/stop')
  @HttpCode(200)
  async stop(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
  ): Promise<ReturnType<ScriptView['summary']>> {
    return (await this.service.stop(actor, ScriptIdInput.from(id))).summary();
  }
}
