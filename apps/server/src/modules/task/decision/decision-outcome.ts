import { BaseEntity, TableEntity } from '../../platform';
import type { DecisionOutcomeNew, DecisionOutcomeRow, DecisionOutcomeSource } from '../task.tables';

// 판단의 결과 점수 (task.decision_outcomes, 추가만): 요청의 결과 카드가 나오면 그 요청의 판단마다 검토 점수를 붙인다.
// 판단 줄은 고치지 않는다 (원칙 2). 회고 · 다음 판단이 "어떤 판단이 잘 됐는지"를 이 점수로 본다
export class DecisionOutcome extends TableEntity<DecisionOutcomeRow, DecisionOutcomeNew> {
  static readonly NOTE_MAX = 1000;

  static open(
    spaceId: string,
    decisionId: string,
    score: number | null,
    source: DecisionOutcomeSource,
    note: string,
    now: Date,
  ): DecisionOutcome {
    const clamped = score === null ? null : Math.max(0, Math.min(100, Math.round(score)));
    return new DecisionOutcome(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        decision_id: decisionId,
        score: clamped,
        note: note.slice(0, DecisionOutcome.NOTE_MAX),
        source,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: DecisionOutcomeRow): DecisionOutcome {
    return new DecisionOutcome(row);
  }
}
