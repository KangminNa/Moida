import { TableRepository } from '../../platform';
import { decisionOutcomes, decisions } from '../task.schema';
import type { DecisionOutcomeRow, DecisionRow } from '../task.tables';
import { Decision } from './decision';
import { DecisionOutcome } from './decision-outcome';

// task.decisions ↔ Decision (추가만)
export class DecisionRepository extends TableRepository<DecisionRow, Decision> {
  protected readonly table = decisions;
  protected readonly noun = '판단';

  protected toEntity(row: DecisionRow): Decision {
    return Decision.restore(row);
  }

  /** 대화의 판단 가운데 아직 검토 점수가 붙지 않은 것의 id */
  async unscoredIn(spaceId: string, chatId: string): Promise<readonly string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT d.id FROM task.decisions d
      WHERE d.space_id = ${spaceId} AND d.chat_id = ${chatId}
        AND NOT EXISTS (
          SELECT 1 FROM task.decision_outcomes o WHERE o.decision_id = d.id AND o.source = 'review')
      ORDER BY d.created_at`;
    return rows.map((r) => r.id);
  }
}

// task.decision_outcomes ↔ DecisionOutcome (추가만)
export class DecisionOutcomeRepository extends TableRepository<
  DecisionOutcomeRow,
  DecisionOutcome
> {
  protected readonly table = decisionOutcomes;
  protected readonly noun = '판단의 결과';

  protected toEntity(row: DecisionOutcomeRow): DecisionOutcome {
    return DecisionOutcome.restore(row);
  }
}
