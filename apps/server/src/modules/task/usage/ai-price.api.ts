import { Body, Controller, Delete, Get, HttpCode, Param, Put, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { AiPriceInput, AiPriceKeyInput } from './ai-price.input';
import { AiPriceService } from './ai-price.service';
import { UsageQuery } from './usage.query';
import type { AiPriceListView, AiPriceView } from './usage.view';

// 설정 › AI의 가격표 (2026-12-01 비용 보기). 관리자만 (Service · Query 첫 줄에서 확인)
@Controller('api/ai/prices')
export class AiPriceController {
  constructor(
    private readonly usage: UsageQuery,
    private readonly service: AiPriceService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<AiPriceListView> {
    return this.usage.prices(actor);
  }

  /** 엔진 · 모델의 가격을 넣거나 바꾼다 */
  @Put(':tool')
  async save(
    @CurrentActor() actor: Actor,
    @Param('tool') tool: string,
    @Body() body: unknown,
  ): Promise<AiPriceView> {
    return (await this.service.save(actor, AiPriceInput.from(body, tool))).view();
  }

  @HttpCode(204)
  @Delete(':tool')
  async remove(
    @CurrentActor() actor: Actor,
    @Param('tool') tool: string,
    @Query('model') model: unknown,
  ): Promise<void> {
    await this.service.remove(actor, AiPriceKeyInput.from(tool, model));
  }
}
