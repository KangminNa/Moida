import { TableRepository } from '../../platform';
import { skillUses } from '../task.schema';
import type { SkillUseRow } from '../task.tables';
import { SkillUse } from './skill-use';

// task.skill_uses ↔ SkillUse (추가만)
export class SkillUseRepository extends TableRepository<SkillUseRow, SkillUse> {
  protected readonly table = skillUses;
  protected readonly noun = '고른 스킬';

  protected toEntity(row: SkillUseRow): SkillUse {
    return SkillUse.restore(row);
  }

  /** 이 일이 이미 이 스킬을 골랐는가 */
  async recorded(taskId: string, skill: string): Promise<boolean> {
    return (await this.findOne({ task_id: taskId, skill })) !== null;
  }
}
