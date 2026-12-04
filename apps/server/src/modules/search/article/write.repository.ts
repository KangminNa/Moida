import { TableRepository } from '../../platform';
import { QuotaRules } from '../quota/quota.policy';
import { writes } from '../search.schema';
import type { WriteRow } from '../search.tables';
import { Write } from './write';

// search.writes ↔ Write
export class WriteRepository extends TableRepository<WriteRow, Write> {
  protected readonly table = writes;
  protected readonly noun = '글 일';

  protected toEntity(row: WriteRow): Write {
    return Write.restore(row);
  }

  /**
   * 이 모집단에 도는 글 일 (잠금). 시간이 지난 것은 failed로 적고 null: 부분 유일 색인이 새 글 일을 막지 않게.
   * 같은 모집단을 advisory 잠금으로 줄 세워 두 검색이 글 일을 둘 열지 않게 한다
   */
  async running(spaceId: string, key: string, hash: string, now: Date): Promise<Write | null> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.writes:${spaceId}:${key}:${hash}`}, 0))`;
    const found = await this.findOne(
      { space_id: spaceId, key, population_hash: hash, status: 'writing' },
      { lock: true },
    );
    if (!found || !found.overdue(now)) return found;
    found.expire(now);
    await this.save(found);
    return null;
  }

  /** 오늘(Asia/Seoul) 공간에서 연 글 일 수 (공간 하루 한도) */
  async openedToday(spaceId: string, now: Date): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM search.writes
      WHERE space_id = ${spaceId} AND created_at >= ${QuotaRules.dayStart(now)}`;
    return row?.n ?? 0;
  }
}
