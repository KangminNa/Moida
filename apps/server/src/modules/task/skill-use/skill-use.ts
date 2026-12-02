import { BaseEntity, TableEntity } from '../../platform';
import type { SkillPackage } from '../skill/skill-package';
import type { SkillUseNew, SkillUseRow } from '../task.tables';

// 일 하나가 고른 스킬 (task.skill_uses, 추가만, 2026-11-28 역할마다 스킬을 키운다). 에이전트가 use_skill로 스킬을 받을 때
// 그 버전과 함께 한 줄 남긴다: 같은 일에 같은 스킬은 한 번 (UNIQUE). 이 줄이 스킬 × 역할 × 버전의 점수가 된다
export class SkillUse extends TableEntity<SkillUseRow, SkillUseNew> {
  static record(
    spaceId: string,
    taskId: string,
    agentId: string,
    skill: SkillPackage,
    now: Date,
  ): SkillUse {
    return new SkillUse(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        task_id: taskId,
        agent_id: agentId,
        skill: skill.name,
        source: skill.source,
        revision: skill.revision,
        hash: skill.hash,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: SkillUseRow): SkillUse {
    return new SkillUse(row);
  }
}
