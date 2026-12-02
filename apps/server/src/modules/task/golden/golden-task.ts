import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { GoldenTaskNew, GoldenTaskRow } from '../task.tables';
import { GoldenTaskView } from './golden.view';

// 골든 과제 하나 (task.golden_tasks, Moda 2 S4a · D10): 내가 맡겨 한 번에 통과한 일을 같은 지시로 다시 돌려 볼 과제.
// Moda가 후보로 올리고(proposed) 관리자가 고르면(active) 돌린다. 내리면(retired) 돌리지 않는다 (줄은 남는다)
export class GoldenTask extends TableEntity<GoldenTaskRow, GoldenTaskNew> {
  static readonly CRITERIA_MAX = 8;
  static readonly LINE_MAX = 200;
  static readonly NOTE_MAX = 500;
  static readonly INSTRUCTION_MAX = 20_000;

  static propose(
    fields: {
      spaceId: string;
      sourceTaskId: string;
      agentId: string;
      title: string;
      instruction: string;
      criteria: readonly string[];
      note: string | null;
    },
    now: Date,
  ): GoldenTask {
    const criteria = fields.criteria.map((c) => c.trim()).filter(Boolean);
    if (criteria.length < 1 || criteria.length > GoldenTask.CRITERIA_MAX)
      throw new RuleViolation(`완료 조건은 1~${GoldenTask.CRITERIA_MAX}개예요`);
    if (criteria.some((c) => c.length > GoldenTask.LINE_MAX))
      throw new RuleViolation(`완료 조건 한 줄은 ${GoldenTask.LINE_MAX}자까지예요`);
    const instruction = fields.instruction.trim().slice(0, GoldenTask.INSTRUCTION_MAX);
    if (instruction === '') throw new RuleViolation('지시가 없는 일은 골든 과제가 되지 못해요');
    return new GoldenTask(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        source_task_id: fields.sourceTaskId,
        agent_id: fields.agentId,
        title: fields.title.trim().slice(0, 200) || '골든 과제',
        instruction,
        criteria,
        status: 'proposed',
        note: fields.note?.trim().slice(0, GoldenTask.NOTE_MAX) || null,
        decided_at: null,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: GoldenTaskRow): GoldenTask {
    return new GoldenTask(row);
  }

  /** 관리자가 고른다 (후보 · 내린 것 모두) */
  activate(now: Date): void {
    if (this.row.status === 'active') return;
    this.put('status', 'active');
    this.put('decided_at', now);
  }

  /** 관리자가 내린다 */
  retire(now: Date): void {
    if (this.row.status === 'retired') return;
    this.put('status', 'retired');
    this.put('decided_at', now);
  }

  view(): GoldenTaskView {
    return new GoldenTaskView(this.row, null);
  }
}
