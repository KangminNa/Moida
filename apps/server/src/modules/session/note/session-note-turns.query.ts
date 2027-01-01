import { Injectable } from '@nestjs/common';
import { BaseQuery, Database } from '../../platform';
import { SessionRuleWordsQuery } from '../rule/session-rule-words.query';
import { SessionShareQuery } from '../share/session-share.query';
import type { NoteTurn } from './session-note.policy';

/** 세션 하나의 회차들 (사람이 한 말이 있는 것만, 차례대로) */
export interface NoteTurns {
  readonly lastN: number;
  readonly turns: readonly (NoteTurn & { readonly at: Date })[];
}

/**
 * 결론을 뽑을 세션과 그 회차 (docs/세션.md 13장): 사람 말과 그 회차의 마지막 답. 도구가 한 일 · 파일 내용은 싣지 않는다.
 * 보는 세션과 사람의 말을 가리는 법은 되풀이된 지적(12장)과 같다: 하위 에이전트 · 보내지 않기로 한 세션은 보지 않는다
 */
@Injectable()
export class SessionNoteTurnsQuery extends BaseQuery {
  /** 답이 길면 앞과 끝만 */
  private static readonly HEAD = 1000;
  private static readonly TAIL = 280;

  constructor(
    db: Database,
    private readonly words: SessionRuleWordsQuery,
  ) {
    super(db);
  }

  /** 조용해졌고 아직 읽지 않은 회차가 있는 세션 (오래된 것부터) */
  async due(spaceId: string, now: Date, limit: number): Promise<readonly string[]> {
    const quiet = new Date(now.getTime() - SessionRuleWordsQuery.QUIET_MS);
    const since = new Date(now.getTime() - SessionRuleWordsQuery.DAYS * 86_400_000);
    const held = await SessionShareQuery.withheldOf(this.sql, spaceId);
    const rows = await this.sql<{ id: string }[]>`
      SELECT s.id FROM session.sessions s LEFT JOIN session.note_reads r ON r.id = s.id
       WHERE s.space_id = ${spaceId} AND s.origin IN ('device', 'moda')
         AND s.parent_kind IS DISTINCT FROM 'subagent'
         AND s.last_at BETWEEN ${since} AND ${quiet} AND s.updated_at <= ${quiet}
         AND s.id <> ALL(${held}::uuid[])
         AND EXISTS (SELECT 1 FROM session.turns t
                      WHERE t.session_id = s.id AND t.ask IS NOT NULL AND t.n > coalesce(r.to_n, 0))
       ORDER BY s.last_at, s.id LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }

  async of(spaceId: string, sessionId: string): Promise<NoteTurns | null> {
    const said = await this.words.said(spaceId, sessionId);
    if (!said) return null;
    const { HEAD, TAIL } = SessionNoteTurnsQuery;
    const rows = await this.sql<{ n: number; answer: string }[]>`
      SELECT t.n, CASE WHEN length(l.text) > ${HEAD + TAIL}
                       THEN left(l.text, ${HEAD}) || ' … ' || right(l.text, ${TAIL}) ELSE l.text END AS answer
        FROM session.turns t
        JOIN LATERAL (SELECT regexp_replace(text, '\\s+', ' ', 'g') AS text FROM session.lines
               WHERE session_id = t.session_id AND seq BETWEEN t.seq_from AND t.seq_to
                 AND role = 'assistant' AND kind = 'say' ORDER BY seq DESC LIMIT 1) l ON true
       WHERE t.session_id = ${sessionId}`;
    const answers = new Map(rows.map((r) => [r.n, r.answer.trim()]));
    return {
      lastN: said.lastN,
      turns: said.words.map((w) => ({
        n: w.n,
        at: w.at,
        day: w.at.toISOString().slice(5, 10),
        say: w.text,
        answer: answers.get(w.n) ?? '',
      })),
    };
  }
}
