import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { OpenTrialInput, TrialDecideInput, TrialIdInput } from './trial.input';
import { TrialQuery } from './trial.query';
import { TrialService } from './trial.service';
import type { TrialListView, TrialView } from './trial.view';

// 견주기 (콘솔 › 검색 › 성적, docs/검색.md 13c). 관리자만 (Service · Query 첫 줄에서 확인).
// 견주기 · 시범은 서버가 돌리고(LoopJob), 반영 · 버리기는 관리자가 누른다
@Controller('api/search/trials')
export class TrialController {
  constructor(
    private readonly query: TrialQuery,
    private readonly service: TrialService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<TrialListView> {
    return this.query.list(actor);
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<TrialView> {
    return this.query.get(actor, TrialIdInput.from(id));
  }

  /** 관리자의 견주기 { requestId, addRules, retireRuleIds, weights?, why, skipPilot? } */
  @Post()
  @HttpCode(201)
  async open(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<TrialView> {
    return (await this.service.open(actor, OpenTrialInput.from(body))).view();
  }

  /** 반영 { version } */
  @Post(':id/adopt')
  @HttpCode(200)
  async adopt(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TrialView> {
    return (await this.service.adopt(actor, TrialDecideInput.from(id, body))).view();
  }

  /** 버리기 { version } */
  @Post(':id/drop')
  @HttpCode(200)
  async drop(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<TrialView> {
    return (await this.service.drop(actor, TrialDecideInput.from(id, body))).view();
  }
}
