import { type LearnGiven, SessionLearnRead } from '../learn/session-learn-read';
import type { RuleReadRow } from '../session.tables';

/** 꺼낼 때 모델에게 준 것 */
export interface RuleGiven extends LearnGiven {
  /** r1부터의 규칙 id */
  readonly rules: readonly string[];
}

/** 세션 하나를 규칙 뽑기로 어디까지 읽었나 (session.rule_reads) */
export class SessionRuleRead extends SessionLearnRead<RuleGiven> {
  static open(spaceId: string, sessionId: string, now: Date): SessionRuleRead {
    return new SessionRuleRead(SessionLearnRead.blank(spaceId, sessionId, now), true);
  }

  static restore(row: RuleReadRow): SessionRuleRead {
    return new SessionRuleRead(row);
  }
}
