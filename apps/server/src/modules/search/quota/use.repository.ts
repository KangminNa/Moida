import { TableRepository } from '../../platform';
import { uses } from '../search.schema';
import type { UseRow } from '../search.tables';
import { type QuotaCounts, QuotaRules } from './quota.policy';
import { Use } from './use';

// search.uses ↔ Use (추가만). 횟수를 셀 때 쓴다: 한 사람의 쓰기를 셀 때는 그 사람을 advisory 잠금으로 줄 세운다
export class UseRepository extends TableRepository<UseRow, Use> {
  protected readonly table = uses;
  protected readonly noun = '쓴 횟수';

  protected toEntity(row: UseRow): Use {
    return Use.restore(row);
  }

  /** 한 사람의 셈을 줄 세운다 (두 검색이 같은 마지막 한 번을 함께 쓰지 못하게) */
  async lockReader(readerId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.uses:${readerId}`}, 0))`;
  }

  /** 이 사람 · 이 질문이 이번 주에 이미 센 줄인가 */
  counted(readerId: string, key: string, weekStart: string): Promise<boolean> {
    return this.exists(uses, { reader_id: readerId, key, week_start: weekStart });
  }

  /** 넣는다. 같은 주 · 같은 질문은 한 번만 (이미 있으면 넣지 않는다) */
  async keep(use: Use): Promise<void> {
    await this.sql`
      INSERT INTO search.uses ${this.sql(use.unsaved as never)}
      ON CONFLICT (reader_id, key, week_start) DO NOTHING`;
  }

  /** 셈에 쓰는 수. 기다리는 글 일 · 요청 글은 몫을 미리 잡는다. skipWrite: 지금 끝내는 글 일은 뺀다 */
  async counts(readerId: string, now: Date, skipWrite: string | null = null): Promise<QuotaCounts> {
    const week = QuotaRules.weekStart(now);
    const stale = new Date(now.getTime() - QuotaRules.WRITE_MS);
    const [row] = await this.sql<{ free: number; week: number; pending: number }[]>`
      SELECT
        (SELECT count(*)::int FROM search.uses WHERE reader_id = ${readerId} AND paid_by = 'free') AS free,
        (SELECT count(*)::int FROM search.uses
          WHERE reader_id = ${readerId} AND paid_by = 'weekly' AND week_start = ${week}) AS week,
        (SELECT count(*)::int FROM search.writes
          WHERE reader_id = ${readerId} AND status = 'writing' AND created_at > ${stale}
            AND id IS DISTINCT FROM ${skipWrite}::uuid)
        + (SELECT count(*)::int FROM search.subscriptions
          WHERE reader_id = ${readerId} AND cadence = 'once' AND status = 'active') AS pending`;
    return { freeUsed: row?.free ?? 0, weekUsed: row?.week ?? 0, pending: row?.pending ?? 0 };
  }
}
