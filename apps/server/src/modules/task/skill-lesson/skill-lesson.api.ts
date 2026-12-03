import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import { LessonStatusInput, WriteLessonInput } from './skill-lesson.input';
import { SkillLessonQuery } from './skill-lesson.query';
import { SkillLessonService } from './skill-lesson.service';
import type { SkillLessonListView, SkillLessonView } from './skill-lesson.view';

// 스킬의 교훈 (Moida 2 S4c, 스킬 화면의 교훈). 관리자만 (Service · Query 첫 줄에서 확인).
// 에이전트는 propose_lesson으로 내고, 관리자는 여기서 바로 쓰고 · 내리고 · 되살린다
@Controller('api/lessons')
export class SkillLessonController {
  constructor(
    private readonly query: SkillLessonQuery,
    private readonly service: SkillLessonService,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query('skill') skill?: string): Promise<SkillLessonListView> {
    return this.query.list(actor, skill?.trim() || null);
  }

  /** 관리자가 쓴 교훈 { skill, body }: 바로 쓰는 줄 */
  @Post()
  async write(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<SkillLessonView> {
    return (await this.service.write(actor, WriteLessonInput.from(body))).view();
  }

  /** 내리기 · 되살리기 { status, version } */
  @Patch(':id')
  async update(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<SkillLessonView> {
    return (await this.service.setStatus(actor, LessonStatusInput.from(id, body))).view();
  }
}
