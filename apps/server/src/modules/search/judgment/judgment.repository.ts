import { TableRepository } from '../../platform';
import { judgments } from '../search.schema';
import type { JudgmentRow } from '../search.tables';
import { Judgment } from './judgment';

// search.judgments ↔ Judgment (추가만)
export class JudgmentRepository extends TableRepository<JudgmentRow, Judgment> {
  protected readonly table = judgments;
  protected readonly noun = '판정';

  protected toEntity(row: JudgmentRow): Judgment {
    return Judgment.restore(row);
  }

  /** 공간의 카드인가 (사람 판정의 카드 확인) */
  async cardInSpace(spaceId: string, cardId: string): Promise<boolean> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.cards WHERE id = ${cardId} AND space_id = ${spaceId}`;
    return (row?.n ?? 0) > 0;
  }
}
