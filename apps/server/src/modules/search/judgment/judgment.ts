import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { JudgmentJudgedBy, JudgmentNew, JudgmentRow } from '../search.tables';

// 판정 한 줄 (search.judgments, 추가만, docs/검색.md 6.2 · 13c): (질문 열쇠, 카드)에 관련도 0 · 1 · 2.
// AI 판정과 사람 판정이 따로 쌓이고, 쓰는 값은 사람 판정의 마지막, 없으면 AI의 마지막 (JudgmentQuery.grades)
export class Judgment extends TableEntity<JudgmentRow, JudgmentNew> {
  static readonly GRADES = [0, 1, 2] as const;

  static open(
    fields: {
      spaceId: string;
      key: string;
      cardId: string;
      grade: number;
      judgedBy: JudgmentJudgedBy;
      taskId: string | null;
    },
    now: Date,
  ): Judgment {
    if (!(Judgment.GRADES as readonly number[]).includes(fields.grade))
      throw new RuleViolation('grade는 0 · 1 · 2 중 하나예요');
    return new Judgment(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        key: fields.key,
        card_id: fields.cardId,
        grade: fields.grade,
        judged_by: fields.judgedBy,
        task_id: fields.taskId,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: JudgmentRow): Judgment {
    return new Judgment(row);
  }
}
