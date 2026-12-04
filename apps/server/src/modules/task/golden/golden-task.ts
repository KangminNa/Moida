import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { GoldenTaskKind, GoldenTaskNew, GoldenTaskRow } from '../task.tables';
import { GoldenTaskView } from './golden.view';
import { GoldenKinds } from './golden-kind.policy';

// 골든 과제 하나 (task.golden_tasks, Moda 2 S4a · D10): 내가 맡겨 한 번에 통과한 일을 같은 지시로 다시 돌려 볼 과제.
// Moda가 후보로 올리고(proposed) 관리자가 고르면(active) 돌린다. 내리면(retired) 돌리지 않는다 (줄은 남는다).
// 유형(kind, P6)마다 고른 과제의 한도와 성적을 따로 본다: 올릴 때 정하고 관리자가 바꾼다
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
      kind: string;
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
        kind: GoldenTask.kindOf(fields.kind),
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

  /** 관리자가 유형을 바꾼다. 고른 과제면 새 유형의 한도는 부르는 쪽(GoldenService)이 센다 */
  reclassify(kind: string): void {
    this.put('kind', GoldenTask.kindOf(kind));
  }

  get kind(): GoldenTaskKind {
    return this.row.kind;
  }

  get active(): boolean {
    return this.row.status === 'active';
  }

  /** 관리자가 고른다 (후보 · 내린 것 모두). 유형의 한도는 부르는 쪽이 센다 */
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

  private static kindOf(value: string): GoldenTaskKind {
    const kind = GoldenKinds.parse(value);
    if (kind === null) throw new RuleViolation('모르는 골든 과제 유형이에요');
    return kind;
  }

  view(): GoldenTaskView {
    return new GoldenTaskView(this.row, null);
  }
}
