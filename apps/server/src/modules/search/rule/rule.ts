import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import { RULE_KIND, RULE_STATUS, type RuleNew, type RuleRow } from '../search.tables';
import { RuleView } from './rule.view';
import { RuleValues } from './rule-value.policy';

/** 규칙을 쓴 쪽 */
type Writer = RuleRow['created_by'];

// 규칙 한 줄 (search.rules, docs/검색.md 6.1). 질문 읽기 · 관련 붙이기의 사전.
// 상태: candidate(AI 제안) → active(쓰는 것) → retired(내린 것), 되살리기 됨. 사람이 쓴 규칙은 AI가 내리지 못한다 (원칙 3)
export class Rule extends TableEntity<RuleRow, RuleNew> {
  static readonly OWNER: Writer = 'owner';

  static open(
    fields: {
      spaceId: string;
      kind: string;
      term: string;
      value: Readonly<Record<string, unknown>>;
      createdBy: Writer;
      taskId: string | null;
    },
    now: Date,
  ): Rule {
    if (!ValueList.has(RULE_KIND, fields.kind))
      throw new RuleViolation(`kind는 ${RULE_KIND.join(' · ')} 중 하나예요`);
    return new Rule(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        kind: fields.kind,
        term: RuleValues.term(fields.term),
        value: RuleValues.clean(fields.kind, fields.value),
        // 사람이 쓴 규칙은 바로 쓰고, AI가 쓴 규칙은 후보로 (S4에서 견주고 관리자가 올린다)
        status: fields.createdBy === Rule.OWNER ? 'active' : 'candidate',
        created_by: fields.createdBy,
        task_id: fields.taskId,
        helpful: 0,
        harmful: 0,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: RuleRow): Rule {
    return new Rule(row);
  }

  /** 상태 바꾸기 (관리자). AI의 상태 바꾸기는 S4에서 사람이 쓴 규칙을 막고 더한다 */
  setStatus(status: string): void {
    if (!ValueList.has(RULE_STATUS, status))
      throw new RuleViolation(`status는 ${RULE_STATUS.join(' · ')} 중 하나예요`);
    this.put('status', status);
  }

  view(): RuleView {
    return new RuleView(this.row);
  }
}
