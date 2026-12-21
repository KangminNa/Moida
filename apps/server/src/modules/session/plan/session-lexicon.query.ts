import { type Lexeme, type PairCount, PlanLearn } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { BaseQuery } from '../../platform';
import { SessionMarkQuery } from '../mark/session-mark.query';

// context 계획 C3c의 말 → 대상 사전 (docs/세션.md 10장). 지난 회차의 사람 말 낱말(turns.terms)과 그 회차가 닿은 대상(turn_targets)이
// 함께 나온 수로 lift를 셈한다 (PlanLearn, 표에 두지 않고 읽을 때). 계획 뒤에 Moda가 읽은 회차에서 온 짝은 2배로 친다
@Injectable()
export class SessionLexiconQuery extends BaseQuery {
  /** 성적 화면의 사전: 많이 나온 낱말 수 · 보이는 짝 수 */
  private static readonly TOP_WORDS = 40;
  private static readonly SHOWN = 20;

  /** 요청 낱말의 사전 (이미 질문에 있는 대상 빼고, 모두 5개까지) */
  static async expand(
    sql: BaseQuery['sql'],
    spaceId: string,
    words: readonly string[],
    known: ReadonlySet<string>,
  ): Promise<Lexeme[]> {
    if (words.length === 0) return [];
    const { pairs, turns } = await SessionLexiconQuery.pairs(sql, spaceId, words);
    return PlanLearn.lexicon(
      pairs.filter((p) => !known.has(p.target)),
      turns,
    );
  }

  /** 성적 화면: 이 공간에서 많이 나온 낱말들의 사전 (20짝까지) */
  static async top(sql: BaseQuery['sql'], spaceId: string): Promise<Lexeme[]> {
    const rows = await sql<{ word: string }[]>`
      SELECT w.word FROM session.turns t
        JOIN session.sessions s ON s.id = t.session_id
       CROSS JOIN LATERAL unnest(t.terms) AS w(word)
       WHERE s.space_id = ${spaceId}
       GROUP BY w.word HAVING count(*) >= ${PlanLearn.PAIR_MIN}
       ORDER BY count(*) DESC, w.word LIMIT ${SessionLexiconQuery.TOP_WORDS}`;
    if (rows.length === 0) return [];
    const { pairs, turns } = await SessionLexiconQuery.pairs(
      sql,
      spaceId,
      rows.map((r) => r.word),
    );
    return PlanLearn.lexicon(pairs, turns, SessionLexiconQuery.SHOWN);
  }

  /** 낱말 × 대상의 함께 나온 회차 · 세션, 낱말 · 대상의 회차 수, 읽힌 회차 수. 함께 나온 수가 모자란 짝은 SQL에서 거른다 */
  private static async pairs(
    sql: BaseQuery['sql'],
    spaceId: string,
    words: readonly string[],
  ): Promise<{ pairs: PairCount[]; turns: number }> {
    const list = [...new Set(words)];
    const [count] = await sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId}`;
    const pairs = await sql<PairCount[]>`
      WITH dm AS (${SessionMarkQuery.drops(sql, spaceId)}), wt AS (
        SELECT w.word, t.id AS turn_id, t.session_id, t.n, t.seq_from, t.seq_to
          FROM session.turns t
          JOIN session.sessions s ON s.id = t.session_id
         CROSS JOIN LATERAL unnest(t.terms) AS w(word)
         WHERE s.space_id = ${spaceId} AND t.terms && ${list}::text[] AND w.word = ANY(${list}::text[])
      ), wc AS (
        SELECT word, count(DISTINCT turn_id)::int AS n FROM wt GROUP BY word
      ), pr AS (
        SELECT wt.word, tt.kind, tt.key,
               count(DISTINCT wt.turn_id)::int AS n_both,
               count(DISTINCT wt.session_id)::int AS n_sessions,
               count(DISTINCT wt.turn_id) FILTER (WHERE EXISTS (
                 SELECT 1 FROM session.uses u
                  WHERE u.space_id = ${spaceId} AND u.via = 'read' AND u.session_id = wt.session_id
                    AND u.seq_from <= wt.seq_to AND u.seq_to >= wt.seq_from))::int AS n_read,
               count(DISTINCT wt.turn_id) FILTER (WHERE EXISTS (
                 SELECT 1 FROM dm WHERE dm.session_id = wt.session_id
                    AND (dm.n IS NULL OR dm.n = wt.n)))::int AS n_dropped
          FROM wt JOIN session.turn_targets tt ON tt.turn_id = wt.turn_id
         WHERE tt.kind <> 'command'
         GROUP BY wt.word, tt.kind, tt.key
        HAVING count(DISTINCT wt.turn_id) >= ${PlanLearn.PAIR_MIN}
           AND count(DISTINCT wt.session_id) >= ${PlanLearn.PAIR_SESSIONS}
      ), tc AS (
        SELECT tt.kind, tt.key, count(DISTINCT tt.turn_id)::int AS n
          FROM session.turn_targets tt
          JOIN (SELECT DISTINCT kind, key FROM pr) q ON q.kind = tt.kind AND q.key = tt.key
          JOIN session.turns t ON t.id = tt.turn_id
          JOIN session.sessions s ON s.id = t.session_id
         WHERE s.space_id = ${spaceId}
         GROUP BY tt.kind, tt.key
      )
      SELECT pr.word, pr.kind || ':' || pr.key AS target, pr.n_both AS both, pr.n_sessions AS sessions,
             wc.n AS word_turns, tc.n AS target_turns, pr.n_read AS read,
             pr.n_dropped AS dropped
        FROM pr JOIN wc ON wc.word = pr.word JOIN tc ON tc.kind = pr.kind AND tc.key = pr.key`;
    return { pairs, turns: count?.n ?? 0 };
  }
}
