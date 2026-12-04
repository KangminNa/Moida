import { Body, Controller, Get, Put } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { QuotaInput } from './quota.input';
import { QuotaQuery } from './quota.query';
import { QuotaService } from './quota.service';
import type { QuotaView } from './quota.view';

// 횟수 설정 (콘솔 › 검색 › 가입, docs/검색.md 13b). 관리자만
//   GET api/search/quota  → { freeTotal, weekly, spaceDaily, lettersAuto, subscriptionsMax, collectsDaily, requestsOpen, version } (줄이 없으면 기본값 · version 0)
//   PUT api/search/quota  { freeTotal, weekly, spaceDaily, lettersAuto, subscriptionsMax, collectsDaily, requestsOpen, version }
@Controller('api/search/quota')
export class QuotaController {
  constructor(
    private readonly query: QuotaQuery,
    private readonly service: QuotaService,
  ) {}

  @Get()
  get(@CurrentActor() actor: Actor): Promise<QuotaView> {
    return this.query.settings(actor);
  }

  @Put()
  update(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<QuotaView> {
    return this.service.update(actor, QuotaInput.from(body));
  }
}
