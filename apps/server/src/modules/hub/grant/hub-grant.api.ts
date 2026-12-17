import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { HubView } from '../computer/hub.view';
import { GrantIdInput, GrantInput } from './hub-grant.input';
import { HubGrantService } from './hub-grant.service';

// 허브 권한 (H1 2026-12-17): 사람이 웹에서 손 × 대상 × read/write를 준다 · 거둔다 · 다시 켠다. 관리자만 (원칙 7)
@Controller('api')
export class HubGrantController {
  constructor(private readonly service: HubGrantService) {}

  @Post('hubs/:id/grants')
  grant(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.grant(actor, GrantInput.from(id, body));
  }

  @Post('hub-grants/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.service.revoke(actor, GrantIdInput.from(id));
  }

  @Post('hub-grants/:id/restore')
  @HttpCode(200)
  restore(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.service.restore(actor, GrantIdInput.from(id));
  }
}
