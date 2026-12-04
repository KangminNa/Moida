import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { type Actor, CurrentActor, VersionInput } from '../../platform';
import { ImportSkillInput } from './skill-draft.input';
import { SkillDraftQuery } from './skill-draft.query';
import { SkillDraftService } from './skill-draft.service';
import type { SkillDraftDecidedView, SkillDraftListView, SkillDraftView } from './skill-draft.view';

// 스킬 메뉴의 "에이전트가 제안한 스킬" (2026-11-28 역할마다 스킬을 키운다). 관리자만 (Service · Query 첫 줄에서 확인).
// 받아들이기는 그 일이 끝난 뒤, 제안한 뒤 그 스킬이 바뀌지 않았을 때만 (아니면 422 · 409)
@Controller('api/skill-drafts')
export class SkillDraftController {
  constructor(
    private readonly query: SkillDraftQuery,
    private readonly service: SkillDraftService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor): Promise<SkillDraftListView> {
    return this.query.list(actor);
  }

  /** 바깥 스킬 가져오기 { url, name?, useWhen?, roles?, note? } (P7): 제안으로 쌓고 받아들이기는 아래 adopt */
  @Post('import')
  async importFrom(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SkillDraftView> {
    return (await this.service.importFrom(actor, ImportSkillInput.from(body))).view();
  }

  /** 받아들이기 { version } */
  @HttpCode(200)
  @Post(':id/adopt')
  async adopt(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SkillDraftDecidedView> {
    return (await this.service.adopt(actor, VersionInput.from(id, body))).decidedView();
  }

  /** 버리기 { version } */
  @HttpCode(200)
  @Post(':id/dismiss')
  async dismiss(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SkillDraftDecidedView> {
    return (await this.service.dismiss(actor, VersionInput.from(id, body))).decidedView();
  }
}
