import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import { DropTrialInput, ProposeTrialInput } from './config-trial.input';
import { ConfigTrialQuery } from './config-trial.query';
import { ConfigTrialService } from './config-trial.service';
import type { ConfigTrialListView, ConfigTrialView } from './config-trial.view';

// 설정 견주기 (설정 › 에이전트 › 견주기, docs/운영.md 13.5 P7). 관리자만 (Service · Query 첫 줄에서 확인).
// 열기 · 승인(골든 비교를 연다) · 반영(이긴 것만, 설정을 바꾼다) · 거두기
@Controller('api/config-trials')
export class ConfigTrialController {
  constructor(
    private readonly query: ConfigTrialQuery,
    private readonly service: ConfigTrialService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<ConfigTrialListView> {
    return this.query.list(actor);
  }

  /** 열기 { kind, agentId?, candidate, reason?, costMargin? } */
  @Post()
  async propose(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ConfigTrialView> {
    return (await this.service.propose(actor, ProposeTrialInput.from(body))).view();
  }

  /** 승인 { version }: 골든 과제로 견주기 시작 */
  @Post(':id/approve')
  @HttpCode(200)
  async approve(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ConfigTrialView> {
    return (await this.service.approve(actor, VersionInput.from(id, body))).view();
  }

  /** 반영 { version }: 이긴 견주기의 설정으로 바꾼다 */
  @Post(':id/adopt')
  @HttpCode(200)
  async adopt(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ConfigTrialView> {
    return (await this.service.adopt(actor, VersionInput.from(id, body))).view();
  }

  /** 거두기 { version, note? } */
  @Post(':id/drop')
  @HttpCode(200)
  async drop(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ConfigTrialView> {
    return (await this.service.drop(actor, DropTrialInput.from(id, body))).view();
  }
}
