import { Controller, Get, Param } from '@nestjs/common';
import { type Actor, CurrentActor } from '../../platform';
import type { SkillRoleView } from '../skill/skill.view';
import { SkillUseQuery } from './skill-use.query';

// 에이전트 화면의 역할별 스킬 (2026-11-28 역할마다 스킬을 키운다): 그 역할을 키우는 스킬과 버전마다의 점수(성장 기록).
// 관리자만 (Query 첫 줄에서 확인). 모르는 역할이면 스킬 없이 돌려준다
@Controller('api/skill-roles')
export class SkillRoleController {
  constructor(private readonly query: SkillUseQuery) {}

  @Get(':role')
  role(@CurrentActor() actor: Actor, @Param('role') role: string): Promise<SkillRoleView> {
    return this.query.role(actor, role);
  }
}
