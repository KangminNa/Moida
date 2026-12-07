import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { ServiceRunInput, ServiceRunWaitInput } from './service-run.input';
import { ServiceRunQuery } from './service-run.query';
import { ServiceRunService } from './service-run.service';
import type { ServiceRunView } from './service-run.view';

// 바깥 요청 (바깥 서비스, docs/바깥연결.md, 2026-12-07). Authorization: Bearer moida_svc_… (쿠키가 아니라 SameSiteGuard 없음)
//   POST api/ext/v1/runs             { requestId, instruction, label?, input?, format? } → 202 요청
//   GET  api/ext/v1/runs/:id         ?waitSeconds=0~25 → 요청 (끝났으면 result)
//   POST api/ext/v1/runs/:id/cancel  → 거둔 요청
@Controller('api/ext/v1')
export class ServiceRunController {
  constructor(
    private readonly query: ServiceRunQuery,
    private readonly service: ServiceRunService,
  ) {}

  @Post('runs')
  @HttpCode(202)
  enqueue(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ServiceRunView> {
    return this.service.enqueue(actor, ServiceRunInput.from(body));
  }

  @Get('runs/:id')
  get(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Query('waitSeconds') wait: unknown,
  ): Promise<ServiceRunView> {
    return this.query.get(actor, ServiceRunWaitInput.from(id, wait));
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ServiceRunView> {
    return this.service.cancel(actor, ServiceRunWaitInput.from(id, undefined).id);
  }
}
