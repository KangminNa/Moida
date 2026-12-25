import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HookProjectInput, PutHooksInput, ReleaseHooksInput } from './hook.input';
import { HookQuery } from './hook.query';
import { HookService } from './hook.service';
import type { HookPanelView, HookSetView, MoidaHooksView } from './hook.view';

// 훅 API (docs/운영.md D28 · 13.5 P5, 관리자만). Input 만들기 → Service·Query 메서드 하나 → View.
// Moida 전체는 api/hooks, 프로젝트는 api/projects/:id/hooks (저장소 파일의 훅 · 최근 막힘과 함께 읽는다)
@Controller('api/hooks')
export class HookController {
  constructor(
    private readonly query: HookQuery,
    private readonly service: HookService,
  ) {}

  @Get()
  moida(@CurrentActor() actor: Actor): Promise<MoidaHooksView> {
    return this.query.moida(actor);
  }

  @Put()
  async put(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<HookSetView> {
    return (await this.service.put(actor, PutHooksInput.from(null, body))).view();
  }
}

@Controller('api/projects/:id/hooks')
export class ProjectHookController {
  constructor(
    private readonly query: HookQuery,
    private readonly service: HookService,
  ) {}

  @Get()
  panel(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HookPanelView> {
    return this.query.panel(actor, HookProjectInput.from(id).projectId);
  }

  @Put()
  async put(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HookSetView> {
    return (await this.service.put(actor, PutHooksInput.from(id, body))).view();
  }

  @Post('release')
  @HttpCode(200)
  async release(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HookSetView> {
    return (await this.service.release(actor, ReleaseHooksInput.from(id, body))).view();
  }
}
