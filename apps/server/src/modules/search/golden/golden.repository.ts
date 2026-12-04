import { TableRepository } from '../../platform';
import { goldens } from '../search.schema';
import type { GoldenRow } from '../search.tables';
import { Golden } from './golden';

// search.goldens ↔ Golden
export class GoldenRepository extends TableRepository<GoldenRow, Golden> {
  protected readonly table = goldens;
  protected readonly noun = '골든 질문';

  protected toEntity(row: GoldenRow): Golden {
    return Golden.restore(row);
  }

  /** 고른 골든 질문 수 (잠금: 상한을 넘겨 둘이 함께 고르지 않게) */
  async activeCount(spaceId: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.goldens:${spaceId}`}, 0))`;
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.goldens WHERE space_id = ${spaceId} AND status = 'active'`;
    return row?.n ?? 0;
  }

  /** 이 작업이 올린 후보 수 */
  async countByTask(spaceId: string, taskId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.goldens WHERE space_id = ${spaceId} AND task_id = ${taskId}`;
    return row?.n ?? 0;
  }

  /** 공간의 카드 가운데 없는 id (골든 질문의 카드 확인) */
  async missingCards(spaceId: string, ids: readonly string[]): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM search.cards WHERE space_id = ${spaceId} AND id = ANY(${ids as string[]}::uuid[])`;
    const found = new Set(rows.map((r) => r.id));
    return ids.filter((id) => !found.has(id));
  }
}
