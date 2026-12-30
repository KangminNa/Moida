import { PlanCards } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { BaseQuery, Database, SensitivePolicy } from '../../platform';
import { TaskQuery } from '../../task';
import { SessionShareQuery } from '../share/session-share.query';

/** 사람이 한 말 하나 */
export interface PersonWord {
  readonly spaceId: string;
  readonly sessionId: string;
  /** 한 대화로 셀 것 */
  readonly talkId: string;
  readonly n: number;
  readonly at: Date;
  readonly text: string;
  /** 바로 앞 AI의 끝말 */
  readonly before: string | null;
}

/** 세션 하나에서 사람이 한 말들과 그 자리 */
export interface SessionWords {
  readonly id: string;
  readonly ownerId: string | null;
  readonly repo: string | null;
  readonly cwd: string | null;
  /** 세션의 마지막 회차 */
  readonly lastN: number;
  readonly words: readonly PersonWord[];
}

type HeadRow = {
  id: string;
  origin: string;
  owner_id: string | null;
  chat_id: string | null;
  repo: string | null;
  cwd: string | null;
  talk_id: string;
};
type TurnRow = { n: number; at: Date; ask: string; text: string | null; before: string | null };
type SaidRow = TurnRow & { text: string };

/**
 * 규칙을 뽑을 세션과 거기서 사람이 한 말 (docs/세션.md 12장). 웹 · 파일 · AI의 글은 싣지 않는다.
 * 하위 에이전트 · 허브 L2의 세션 · 보내지 않기로 한 세션은 보지 않는다. Moda 세션의 줄은 지시문 틀이라 task에
 * 그 대화에서 사람이 한 말을 물어 줄과 맞춘다 (나눈 일의 지시는 AI가 썼다). 같은 긴 말이 세션마다 되풀이되면
 * 스크립트가 넣은 틀로 보고 뺀다
 */
@Injectable()
export class SessionRuleWordsQuery extends BaseQuery {
  static readonly QUIET_MS = 20 * 60_000;
  /** 이보다 오래된 세션은 보지 않는다: 처음 켤 때 옛 세션을 모두 읽느라 사용량을 쓰지 않게 */
  static readonly DAYS = 14;
  private static readonly TEMPLATE_CHARS = 60;
  private static readonly TEMPLATE_SESSIONS = 3;
  private static readonly SAME = 200;

  constructor(
    db: Database,
    private readonly tasks: TaskQuery,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  /** 조용해졌고 아직 읽지 않은 회차가 있는 세션 (오래된 것부터) */
  async due(spaceId: string, now: Date, limit: number): Promise<readonly string[]> {
    const quiet = new Date(now.getTime() - SessionRuleWordsQuery.QUIET_MS);
    const since = new Date(now.getTime() - SessionRuleWordsQuery.DAYS * 86_400_000);
    const held = await SessionShareQuery.withheldOf(this.sql, spaceId);
    const rows = await this.sql<{ id: string }[]>`
      SELECT s.id FROM session.sessions s LEFT JOIN session.rule_reads r ON r.id = s.id
       WHERE s.space_id = ${spaceId} AND s.origin IN ('device', 'moda')
         AND s.parent_kind IS DISTINCT FROM 'subagent'
         AND s.last_at BETWEEN ${since} AND ${quiet} AND s.updated_at <= ${quiet}
         AND s.id <> ALL(${held}::uuid[])
         AND EXISTS (SELECT 1 FROM session.turns t
                      WHERE t.session_id = s.id AND t.ask IS NOT NULL AND t.n > coalesce(r.to_n, 0))
       ORDER BY s.last_at, s.id LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }

  /** 규칙의 근거가 될 말: 짧은 승인은 뺀다 */
  async of(spaceId: string, sessionId: string): Promise<SessionWords | null> {
    const said = await this.said(spaceId, sessionId);
    return said && { ...said, words: said.words.filter((w) => !PlanCards.isApproval(w.text)) };
  }

  /** 사람이 한 말 모두 (승인까지). 결론 뽑기(13장)도 이것으로 사람의 말을 가린다 */
  async said(spaceId: string, sessionId: string): Promise<SessionWords | null> {
    const [head] = await this.sql<HeadRow[]>`
      WITH RECURSIVE up AS (
        SELECT id, parent_id, parent_kind, 0 AS step FROM session.sessions
         WHERE space_id = ${spaceId} AND id = ${sessionId}
        UNION ALL
        SELECT p.id, p.parent_id, p.parent_kind, up.step + 1
          FROM up JOIN session.sessions p ON p.id = up.parent_id
         WHERE up.parent_kind = 'fork' AND up.step < 20)
      SELECT s.id, s.origin, s.owner_id, s.chat_id, s.cwd,
             coalesce(s.repo, (SELECT o.repo FROM session.sessions o
                 WHERE o.space_id = s.space_id AND o.cwd = s.cwd AND o.repo IS NOT NULL
                 ORDER BY o.last_at DESC NULLS LAST LIMIT 1)) AS repo,
             coalesce(s.chat_id, (SELECT id FROM up ORDER BY step DESC LIMIT 1)) AS talk_id
        FROM session.sessions s WHERE s.space_id = ${spaceId} AND s.id = ${sessionId}`;
    if (!head) return null;
    const turns = await this.sql<TurnRow[]>`
      SELECT t.n, coalesce(t.start_at, s.last_at, s.created_at) AS at, t.ask, l.text, p.decision AS before
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
        LEFT JOIN LATERAL (SELECT text FROM session.lines
               WHERE session_id = t.session_id AND seq BETWEEN t.seq_from AND t.seq_to
                 AND role = 'user' AND kind = 'say' AND ltrim(text) !~ '^<' ORDER BY seq LIMIT 1) l ON true
        LEFT JOIN session.turns p ON p.session_id = t.session_id AND p.n = t.n - 1
       WHERE t.session_id = ${sessionId} AND t.ask IS NOT NULL ORDER BY t.n`;
    const moda = head.origin === 'moda';
    const chat = moda && head.chat_id ? await this.tasks.ownerWords(spaceId, head.chat_id) : null;
    const heard = turns.filter((t): t is SaidRow => t.text !== null);
    const said = moda ? this.inChat(heard, chat?.words ?? []) : await this.typed(spaceId, heard);
    return {
      id: head.id,
      ownerId: moda ? (chat?.ownerId ?? null) : head.owner_id,
      repo: head.repo,
      cwd: head.cwd,
      lastN: turns.at(-1)?.n ?? 0,
      words: said.map((t) => ({
        spaceId,
        sessionId,
        talkId: head.talk_id,
        n: t.n,
        at: t.at,
        text: t.text.trim(),
        before: t.before,
      })),
    };
  }

  /** 지시문 틀 속에서 사람이 한 말을 차례로 찾는다. 찾지 못한 회차는 사람의 말이 아니다 */
  private inChat(turns: readonly SaidRow[], words: readonly string[]): SaidRow[] {
    const said = words.map((w) => this.sensitive.hide(w.trim()));
    const out: SaidRow[] = [];
    let at = 0;
    for (const turn of turns) {
      const found = said.findIndex(
        (w, i) => i >= at && w !== '' && turn.text.includes(w.slice(0, SessionRuleWordsQuery.SAME)),
      );
      if (found < 0) continue;
      out.push({ ...turn, text: said[found] as string });
      at = found + 1;
    }
    return out;
  }

  /** 같은 긴 말이 여러 세션에 그대로 있으면 사람이 친 말이 아니라 스크립트의 틀이다 */
  private async typed(spaceId: string, turns: readonly SaidRow[]): Promise<SaidRow[]> {
    const asks = turns.flatMap((t) =>
      t.ask.length >= SessionRuleWordsQuery.TEMPLATE_CHARS ? [t.ask] : [],
    );
    if (asks.length === 0) return [...turns];
    const rows = await this.sql<{ ask: string }[]>`
      SELECT t.ask FROM session.turns t JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND s.parent_kind IS NULL AND t.ask = ANY(${asks}::text[])
       GROUP BY t.ask
      HAVING count(DISTINCT t.session_id) >= ${SessionRuleWordsQuery.TEMPLATE_SESSIONS}`;
    const copied = new Set(rows.map((r) => r.ask));
    return turns.filter((t) => !copied.has(t.ask));
  }
}
