import { SessionLearnReadRepository } from '../learn/session-learn-read.repository';
import { ruleReads } from '../session.schema';
import type { RuleReadRow } from '../session.tables';
import { SessionRuleRead } from './session-rule-read';

// session.rule_reads ↔ SessionRuleRead
export class SessionRuleReadRepository extends SessionLearnReadRepository<SessionRuleRead> {
  protected readonly table = ruleReads;

  protected toEntity(row: RuleReadRow): SessionRuleRead {
    return SessionRuleRead.restore(row);
  }

  protected open(spaceId: string, sessionId: string, now: Date): SessionRuleRead {
    return SessionRuleRead.open(spaceId, sessionId, now);
  }
}
