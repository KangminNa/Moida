import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { HubGithubIdInput, HubGithubPressInput } from './hub-github.input';
import { HubGithubQuery } from './hub-github.query';
import { HubGithubService } from './hub-github.service';
import type { HubGithubView } from './hub-github.view';

// 웹의 프로젝트 추가 창에서 받을 컴퓨터를 고른 뒤 (docs/허브.md 5d-8). 그 컴퓨터의 주인만. 꺼졌으면 409 offline, 옛 앱이면 409 old_app
@Controller('api/hubs')
export class HubGithubController {
  constructor(
    private readonly service: HubGithubService,
    private readonly query: HubGithubQuery,
  ) {}

  @Get(':id/repos')
  view(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<HubGithubView> {
    return this.query.view(actor, HubGithubIdInput.from(id).hubId);
  }

  @Post(':id/repos')
  @HttpCode(200)
  press(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<HubGithubView> {
    return this.service.press(actor, HubGithubPressInput.from(id, body));
  }
}
