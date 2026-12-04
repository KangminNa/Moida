import { Conflict, Database, TableRepository } from '../../platform';
import { rules } from '../search.schema';
import type { RuleRow } from '../search.tables';
import { Rule } from './rule';

// search.rules ↔ Rule. 쓰는 규칙은 종류 · 낱말마다 하나라 겹치면 DB가 막고 409로 바꾼다
export class RuleRepository extends TableRepository<RuleRow, Rule> {
  protected readonly table = rules;
  protected readonly noun = '규칙';

  protected toEntity(row: RuleRow): Rule {
    return Rule.restore(row);
  }

  override async save(rule: Rule): Promise<void> {
    try {
      await super.save(rule);
    } catch (error) {
      if (Database.isUniqueViolation(error, 'rules_active'))
        throw new Conflict('같은 종류 · 낱말의 규칙을 이미 쓰고 있어요');
      throw error;
    }
  }
}
