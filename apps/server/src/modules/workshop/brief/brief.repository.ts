import { TableRepository } from '../../platform';
import { briefLines } from '../workshop.schema';
import type { BriefLineRow } from '../workshop.tables';
import { BriefLine } from './brief-line';

// workshop.brief_lines ↔ BriefLine (작업장 W3a)
export class BriefRepository extends TableRepository<BriefLineRow, BriefLine> {
  protected readonly table = briefLines;
  protected readonly noun = '기억';

  protected toEntity(row: BriefLineRow): BriefLine {
    return BriefLine.restore(row);
  }

  /** 작업의 끝내지 않은 줄의 글자 수 합. 작업마다 잠근다 (동시에 써도 상한을 넘지 않게) */
  async liveLength(roomId: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`workshop.brief_lines:${roomId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT coalesce(sum(char_length(body)), 0)::int AS n FROM workshop.brief_lines
      WHERE room_id = ${roomId} AND ended_at IS NULL`;
    return Number(row?.n ?? 0);
  }
}
