import { TableRepository } from '../../platform';
import { populations, queries } from '../search.schema';
import type { QueryRow } from '../search.tables';
import { SearchRecord } from './search-record';

// search.queries ↔ SearchRecord (추가만). 모집단(search.populations, 추가만)은 기록과 한 트랜잭션에 함께 남긴다:
// 같은 해시는 한 번만 (해시마다 advisory 잠금 뒤 있는지 본다)
export class SearchRecordRepository extends TableRepository<QueryRow, SearchRecord> {
  protected readonly table = queries;
  protected readonly noun = '검색 기록';

  protected toEntity(row: QueryRow): SearchRecord {
    return SearchRecord.restore(row);
  }

  /** 모집단을 남긴다 (같은 공간 · 해시가 있으면 그대로) */
  async keepPopulation(
    spaceId: string,
    population: {
      hash: string;
      cardIds: readonly string[];
      weightsSeq: number;
      rulesDigest: string;
      trialId: string | null;
      topSize: number;
    },
  ): Promise<void> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.population:${spaceId}:${population.hash}`}, 0))`;
    if (await this.exists(populations, { space_id: spaceId, hash: population.hash })) return;
    await this.insertRows(populations, {
      id: SearchRecord.newId(),
      space_id: spaceId,
      hash: population.hash,
      card_ids: [...population.cardIds],
      weights_seq: population.weightsSeq,
      rules_digest: population.rulesDigest,
      trial_id: population.trialId,
      top_size: population.topSize,
    });
  }
}
