import { TableRepository } from '../../platform';
import { ruleReads } from '../session.schema';
import type { RuleReadRow } from '../session.tables';
import { SessionRuleRead } from './session-rule-read';

// session.rule_reads ↔ SessionRuleRead
export class SessionRuleReadRepository extends TableRepository<RuleReadRow, SessionRuleRead> {
  protected readonly table = ruleReads;
  protected readonly noun = '읽은 자리';

  protected toEntity(row: RuleReadRow): SessionRuleRead {
    return SessionRuleRead.restore(row);
  }

  async lockOrOpen(spaceId: string, sessionId: string, now: Date): Promise<SessionRuleRead> {
    return (
      (await this.lockOrNull(spaceId, sessionId)) ?? SessionRuleRead.open(spaceId, sessionId, now)
    );
  }

  /** 지금 꺼내 둔 것 (잠가서) */
  async taken(spaceId: string): Promise<SessionRuleRead | null> {
    const [row] = await this.sql<RuleReadRow[]>`
      SELECT * FROM session.rule_reads WHERE space_id = ${spaceId} AND state = 'taken' FOR UPDATE`;
    return row ? this.toEntity(row) : null;
  }

  /** since 뒤로 모델에게 물은 세션 수 */
  async askedSince(spaceId: string, since: Date): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM session.rule_reads
       WHERE space_id = ${spaceId} AND asked_at >= ${since}`;
    return row?.n ?? 0;
  }
}
