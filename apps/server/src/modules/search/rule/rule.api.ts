import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { AddRuleInput, AddWeightsInput, ListRulesInput, RuleStatusInput } from './rule.input';
import { RuleQuery } from './rule.query';
import { RuleService } from './rule.service';
import type { RuleListView, RuleView, WeightsListView, WeightsView } from './rule.view';

// 규칙 · 가중치 판 (콘솔 › 검색 › 규칙, docs/검색.md 13.3). 관리자만 (Service · Query 첫 줄에서 확인)
@Controller('api/search')
export class RuleController {
  constructor(
    private readonly query: RuleQuery,
    private readonly service: RuleService,
  ) {}

  /** 규칙 목록 ?kind=&status= */
  @Get('rules')
  list(@CurrentActor() actor: Actor, @Query() raw: unknown): Promise<RuleListView> {
    return this.query.list(actor, ListRulesInput.from(raw));
  }

  /** 규칙 쓰기 { requestId, kind, term, value } (바로 active) */
  @Post('rules')
  async add(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<RuleView> {
    return (await this.service.add(actor, AddRuleInput.from(body))).view();
  }

  /** 상태 { status, version } */
  @Patch('rules/:id')
  async setStatus(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<RuleView> {
    return (await this.service.setStatus(actor, RuleStatusInput.from(id, body))).view();
  }

  @Get('weights')
  weights(@CurrentActor() actor: Actor): Promise<WeightsListView> {
    return this.query.weights(actor);
  }

  /** 가중치 새 판 { requestId, values } */
  @Post('weights')
  @HttpCode(201)
  async addWeights(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<WeightsView> {
    return (await this.service.addWeights(actor, AddWeightsInput.from(body))).view();
  }
}
