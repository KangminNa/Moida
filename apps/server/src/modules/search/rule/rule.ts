import { BaseEntity, DomainEvent, RuleViolation, TableEntity, ValueList } from '../../platform';
import { RULE_KIND, RULE_STATUS, type RuleNew, type RuleRow } from '../search.tables';
import { RuleView } from './rule.view';
import { RuleValues } from './rule-value.policy';

/** 규칙을 쓴 쪽 */
type Writer = RuleRow['created_by'];

// 규칙 한 줄 (search.rules, docs/검색.md 6.1). 질문 읽기 · 관련 붙이기의 사전.
// 상태: candidate(AI 제안) → active(쓰는 것) → retired(내린 것), 되살리기 됨. 사람이 쓴 규칙은 AI가 내리지 못한다 (원칙 3).
// S4: AI의 규칙은 견주기(trials) 한 벌로 견주고 관리자가 반영할 때 active로 들어온다 (adopted).
// 도움 · 해로움은 서버가 하루 한 번 센다(credit): AI가 쓴 규칙이 해로움 HARM_MIN 이상이고 도움의 두 배를 넘으면 서버가 내린다
export class Rule extends TableEntity<RuleRow, RuleNew> {
  static readonly OWNER: Writer = 'owner';
  static readonly RETIRED = 'search.rule.retired';
  static readonly HARM_MIN = 5;

  static open(
    fields: {
      spaceId: string;
      kind: string;
      term: string;
      value: Readonly<Record<string, unknown>>;
      createdBy: Writer;
      taskId: string | null;
      /** 견주기를 반영해 들어오는 규칙 (AI가 썼어도 바로 active) */
      adopted?: boolean;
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
        status: fields.createdBy === Rule.OWNER || fields.adopted ? 'active' : 'candidate',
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

  get createdBy(): Writer {
    return this.row.created_by;
  }

  /** 상태 바꾸기 (관리자 · 견주기 반영) */
  setStatus(status: string): void {
    if (!ValueList.has(RULE_STATUS, status))
      throw new RuleViolation(`status는 ${RULE_STATUS.join(' · ')} 중 하나예요`);
    this.put('status', status);
  }

  /** 도움 · 해로움 더하기 (서버). AI가 쓴 쓰는 규칙이 해로우면 내리고 알린다. 내렸으면 true */
  credit(helpful: number, harmful: number): boolean {
    this.put('helpful', this.row.helpful + helpful);
    this.put('harmful', this.row.harmful + harmful);
    const total = { helpful: this.row.helpful, harmful: this.row.harmful };
    const harms =
      this.row.created_by === 'ai' &&
      this.row.status === 'active' &&
      total.harmful >= Rule.HARM_MIN &&
      total.harmful > total.helpful * 2;
    if (!harms) return false;
    this.put('status', 'retired');
    this.record(
      new DomainEvent(Rule.RETIRED, 1, this.row.space_id, {
        ruleId: this.id,
        kind: this.row.kind,
        term: this.row.term,
        helpful: total.helpful,
        harmful: total.harmful,
      }),
    );
    return true;
  }

  view(): RuleView {
    return new RuleView(this.row);
  }
}
