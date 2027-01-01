import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { HubView } from '../computer/hub.view';
import { AddSiteInput, SiteIdInput } from './my-site.input';
import { MySiteService } from './my-site.service';

// 컴퓨터마다 사람이 더한 사이트 (docs/MCP.md 13장). 그 컴퓨터의 주인만. 읽기는 api/hubs의 sites
@Controller('api')
export class MySiteController {
  constructor(private readonly service: MySiteService) {}

  @Post('hubs/:id/sites')
  add(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubView> {
    return this.service.add(actor, AddSiteInput.from(id, body));
  }

  @Post('hub-sites/:id/remove')
  @HttpCode(200)
  remove(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubView> {
    return this.service.remove(actor, SiteIdInput.from(id));
  }
}
