import { BaseEntity, TableRepository } from '../../platform';
import { rules } from '../session.schema';
import type { RuleRow } from '../session.tables';
import { SessionRule } from './session-rule';
import { SessionRulePolicy } from './session-rule.policy';
import type { PersonWord } from './session-rule-words.query';

// session.rules ↔ SessionRule, 근거(rule_proofs)는 규칙 줄의 잠금 안에서 더하기만 한다
export class SessionRuleRepository extends TableRepository<RuleRow, SessionRule> {
  protected readonly table = rules;
  protected readonly noun = '규칙';

  protected toEntity(row: RuleRow): SessionRule {
    return SessionRule.restore(row);
  }

  /** 꺼낼 때 준 규칙들을 id 차례로 잠근다 */
  async lockAll(spaceId: string, ids: readonly string[]): Promise<Map<string, SessionRule>> {
    const rows = await this.sql<RuleRow[]>`
      SELECT * FROM session.rules WHERE space_id = ${spaceId} AND id = ANY(${ids}::uuid[])
       ORDER BY id FOR UPDATE`;
    return new Map(rows.map((r) => [r.id, this.toEntity(r)]));
  }

  /** 근거를 더한다. 같은 회차는 한 번 */
  async prove(
    rule: SessionRule,
    word: PersonWord,
    ownerId: string | null,
    now: Date,
  ): Promise<void> {
    const row = {
      id: BaseEntity.newId(),
      space_id: word.spaceId,
      rule_id: rule.id,
      session_id: word.sessionId,
      n: word.n,
      talk_id: word.talkId,
      owner_id: ownerId,
      kind: rule.heldAt(word.at) ? 'broken' : 'said',
      said: word.text.slice(0, SessionRulePolicy.SAID_MAX),
      said_at: word.at,
      created_at: now,
    };
    await this.sql`
      INSERT INTO ${this.sql('session.rule_proofs')} ${this.sql(row as never)}
      ON CONFLICT (rule_id, session_id, n) DO NOTHING`;
  }

  async talksOf(ruleId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(DISTINCT talk_id)::int AS n FROM session.rule_proofs WHERE rule_id = ${ruleId}`;
    return row?.n ?? 0;
  }
}
