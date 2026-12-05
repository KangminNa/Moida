import { TableRepository } from '../../platform';
import { terms } from '../account.schema';
import type { TermRow } from '../account.tables';
import { Term } from './terms';

// account.terms ↔ Term (추가만)
export class TermRepository extends TableRepository<TermRow, Term> {
  protected readonly table = terms;
  protected readonly noun = '약관';

  protected toEntity(row: TermRow): Term {
    return Term.restore(row);
  }

  /** 그 종류의 마지막 판 번호 (없으면 0). 같은 공간 · 종류를 잠가 두 관리자가 같은 번호를 쓰지 않게 */
  async lastVersion(spaceId: string, kind: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`account.terms:${spaceId}:${kind}`}, 0))`;
    const [row] = await this.sql<{ version: number | null }[]>`
      SELECT max(version) AS version FROM account.terms WHERE space_id = ${spaceId} AND kind = ${kind}`;
    return row?.version ?? 0;
  }
}
