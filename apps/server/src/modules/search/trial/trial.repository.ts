import { Conflict, Database, TableRepository } from '../../platform';
import { trials } from '../search.schema';
import type { RuleRow, TrialRow } from '../search.tables';
import { Trial } from './trial';

// search.trials ↔ Trial. 끝나지 않은 견주기는 공간에 하나라(trials_open) 겹치면 DB가 막고 409 trial_open으로 바꾼다
export class TrialRepository extends TableRepository<TrialRow, Trial> {
  protected readonly table = trials;
  protected readonly noun = '견주기';

  protected toEntity(row: TrialRow): Trial {
    return Trial.restore(row);
  }

  override async save(trial: Trial): Promise<void> {
    try {
      await super.save(trial);
    } catch (error) {
      if (Database.isUniqueViolation(error, 'trials_open'))
        throw new Conflict('끝나지 않은 견주기가 있어요').because('trial_open');
      throw error;
    }
  }

  /** 공간의 쓰는 규칙 (견주기의 더할 · 내릴 규칙 확인) */
  activeRules(spaceId: string): Promise<Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>[]> {
    return this.sql<Pick<RuleRow, 'id' | 'kind' | 'term' | 'created_by'>[]>`
      SELECT id, kind, term, created_by FROM search.rules
      WHERE space_id = ${spaceId} AND status = 'active'`;
  }
}
