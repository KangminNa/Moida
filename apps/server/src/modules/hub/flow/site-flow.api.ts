import { Controller, Get } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { SiteFlowQuery } from './site-flow.query';
import type { SiteFlowListView } from './site-flow.view';

// 앱이 새것을 확인하는 사이트 (docs/허브.md 8p장): 보기만. 켜고 끄기 · 지우기는 api/schedules
@Controller('api/site-flows')
export class SiteFlowController {
  constructor(private readonly query: SiteFlowQuery) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<SiteFlowListView> {
    return this.query.list(actor);
  }
}
