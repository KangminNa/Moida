import { TableRepository } from '../../platform';
import { weights } from '../search.schema';
import type { WeightRow } from '../search.tables';
import { Weights } from './weights';

// search.weights ↔ Weights (추가만). 새 판의 seq는 공간 advisory 잠금 뒤 마지막 + 1
export class WeightsRepository extends TableRepository<WeightRow, Weights> {
  protected readonly table = weights;
  protected readonly noun = '가중치 판';

  protected toEntity(row: WeightRow): Weights {
    return Weights.restore(row);
  }

  /** 공간의 다음 판 번호 (같은 공간의 새 판끼리 줄 세운다) */
  async nextSeq(spaceId: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.weights:${spaceId}`}, 0))`;
    const [row] = await this.sql<{ seq: number | null }[]>`
      SELECT max(seq) AS seq FROM search.weights WHERE space_id = ${spaceId}`;
    return (row?.seq ?? 0) + 1;
  }
}
