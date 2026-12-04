import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import { GoldenKindInput } from './golden.input';
import { GoldenQuery } from './golden.query';
import { GoldenService } from './golden.service';
import type { GoldenBatchView, GoldenListView, GoldenTaskView } from './golden.view';

// 골든 과제 (에이전트 › 골든 과제, Moda 2 S4a). 관리자만 (Service · Query 첫 줄에서 확인).
// Moda가 올린 후보를 고르고(activate, 유형마다 한도) · 내리고(retire) · 유형을 바꾸고(kind), 지금 한 번 돌린다(run). 매주 한 번은 서버가 연다
@Controller('api/golden')
export class GoldenController {
  constructor(
    private readonly query: GoldenQuery,
    private readonly service: GoldenService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<GoldenListView> {
    return this.query.list(actor);
  }

  /** 고른 과제마다 K번 돌린다 */
  @Post('run')
  @HttpCode(200)
  run(@CurrentActor() actor: Actor): Promise<GoldenBatchView> {
    return this.service.runNow(actor);
  }

  /** 고르기 { version } */
  @Post(':id/activate')
  @HttpCode(200)
  async activate(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GoldenTaskView> {
    return (await this.service.activate(actor, VersionInput.from(id, body))).view();
  }

  /** 유형 바꾸기 { version, kind } (P6) */
  @Post(':id/kind')
  @HttpCode(200)
  async reclassify(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GoldenTaskView> {
    return (await this.service.reclassify(actor, GoldenKindInput.from(id, body))).view();
  }

  /** 내리기 { version } */
  @Post(':id/retire')
  @HttpCode(200)
  async retire(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GoldenTaskView> {
    return (await this.service.retire(actor, VersionInput.from(id, body))).view();
  }
}
