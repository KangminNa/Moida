import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { HubView } from '../computer/hub.view';
import { ShareIdInput, ShareInput } from './hub-share.input';
import { HubShareService } from './hub-share.service';

// 허락 (O5b 2026-12-23, docs/팀.md 7장): 컴퓨터의 주인이 팀 사람에게 손 × 대상 × read/write를 기한과 함께 허락한다 · 거둔다
@Controller('api')
export class HubShareController {
  constructor(private readonly service: HubShareService) {}

  @Post('hubs/:id/shares')
  share(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.share(actor, ShareInput.from(id, body));
  }

  @Post('hub-shares/:id/revoke')
  @HttpCode(200)
  revoke(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.service.revoke(actor, ShareIdInput.from(id));
  }
}
