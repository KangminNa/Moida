import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { AddGoldenInput, GoldenStatusInput } from './golden.input';
import { GoldenQuery } from './golden.query';
import { GoldenService } from './golden.service';
import type { GoldenListView, GoldenView } from './golden.view';

// 골든 질문 (콘솔 › 검색 › 판정, docs/검색.md 13c). 관리자만 (Service · Query 첫 줄에서 확인)
@Controller('api/search/goldens')
export class GoldenController {
  constructor(
    private readonly query: GoldenQuery,
    private readonly service: GoldenService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<GoldenListView> {
    return this.query.list(actor);
  }

  /** 쓰기 { requestId, q, must, mustNot } (바로 고른 것) */
  @Post()
  @HttpCode(201)
  async add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<GoldenView> {
    return (await this.service.add(actor, AddGoldenInput.from(body))).view();
  }

  /** 고르기 · 내리기 { status, version } */
  @Patch(':id')
  async setStatus(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<GoldenView> {
    return (await this.service.setStatus(actor, GoldenStatusInput.from(id, body))).view();
  }
}
