import { Injectable } from '@nestjs/common';
import { BaseQuery, Database } from '../../platform';
import { TaskQuery } from '../../task';
import { SessionNoteTurnsQuery } from '../note/session-note-turns.query';
import { SessionRuleWordsQuery } from '../rule/session-rule-words.query';
import type { NoteKind } from '../session.tables';
import { SessionShareQuery } from '../share/session-share.query';
import type { LeftItem, LeftTurn } from './session-left-ask.policy';

/** 남은 일과 견줄 세션 하나 */
export interface LeftSession {
  /** 결론까지 뽑힌 마지막 회차 */
  readonly toN: number;
  readonly turns: readonly LeftTurn[];
}

type ItemRow = LeftItem & { origin_kind: string; owner_id: string | null; chat_id: string | null };

/**
 * 다른 세션에서 끝났을 수 있는 "남음"과 견줄 세션 (docs/세션.md 13c장). 결론 뽑기(13장)가 지나간 세션만 본다:
 * 그 회차의 결론도 함께 견준다. 하위 에이전트 · 보내지 않기로 한 세션은 보지 않는다
 */
@Injectable()
export class SessionLeftQuery extends BaseQuery {
  /** 처음에 살펴보는 남은 일의 수. 낱말로 맞춰 12개까지 줄인다 */
  private static readonly POOL = 200;

  constructor(
    db: Database,
    private readonly turnsOf: SessionNoteTurnsQuery,
    private readonly words: SessionRuleWordsQuery,
    private readonly tasks: TaskQuery,
  ) {
    super(db);
  }

  /** 조용하고 결론을 뽑았고 아직 견주지 않은 회차가 있는 세션 (오래된 것부터) */
  async due(spaceId: string, now: Date, limit: number): Promise<readonly string[]> {
    const quiet = new Date(now.getTime() - SessionRuleWordsQuery.QUIET_MS);
    const since = SessionLeftQuery.since(now);
    const held = await SessionShareQuery.withheldOf(this.sql, spaceId);
    const rows = await this.sql<{ id: string }[]>`
      SELECT s.id FROM session.sessions s JOIN session.note_reads n ON n.id = s.id
        LEFT JOIN session.left_reads r ON r.id = s.id
       WHERE s.space_id = ${spaceId} AND s.last_at BETWEEN ${since} AND ${quiet}
         AND s.updated_at <= ${quiet} AND s.id <> ALL(${held}::uuid[])
         AND n.state = 'done' AND n.to_n > coalesce(r.to_n, 0)
       ORDER BY s.last_at, s.id LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }

  /** 아직 견주지 않은 회차들 (after 뒤, 결론을 뽑은 데까지) */
  async session(spaceId: string, sessionId: string, after: number): Promise<LeftSession | null> {
    const [read] = await this.sql<{ to_n: number }[]>`
      SELECT to_n FROM session.note_reads WHERE space_id = ${spaceId} AND id = ${sessionId}`;
    const found = read && (await this.turnsOf.of(spaceId, sessionId));
    if (!found) return null;
    const notes = await this.sql<{ n: number; kind: NoteKind; text: string }[]>`
      SELECT n, kind, note AS text FROM session.notes
       WHERE space_id = ${spaceId} AND session_id = ${sessionId} AND state = 'active' ORDER BY n, id`;
    return {
      toN: read.to_n,
      turns: found.turns
        .filter((t) => t.n > after && t.n <= read.to_n)
        .map((t) => ({ ...t, notes: notes.filter((o) => o.n === t.n) })),
    };
  }

  /** 같은 사람의 다른 세션에 켜져 있는 남은 일. 사람이 쓰거나 다시 켠 것은 빼고 */
  async items(spaceId: string, sessionId: string, now: Date): Promise<readonly LeftItem[]> {
    const mine = await this.words.said(spaceId, sessionId);
    if (!mine) return [];
    const held = await SessionShareQuery.withheldOf(this.sql, spaceId);
    const rows = await this.sql<ItemRow[]>`
      SELECT o.id, o.note AS text, coalesce(t.end_at, t.start_at, o.created_at) AS at,
             coalesce(l.text, '') AS origin, s.origin AS origin_kind, s.owner_id, s.chat_id
        FROM session.notes o JOIN session.sessions s ON s.id = o.session_id
        LEFT JOIN session.turns t ON t.session_id = o.session_id AND t.n = o.n
        LEFT JOIN LATERAL (SELECT left(text, 4000) AS text FROM session.lines
               WHERE session_id = t.session_id AND seq BETWEEN t.seq_from AND t.seq_to
                 AND role = 'assistant' AND kind = 'say' ORDER BY seq DESC LIMIT 1) l ON true
       WHERE o.space_id = ${spaceId} AND o.kind = 'left' AND o.state = 'active'
         AND o.written_by = 'ai' AND o.kept_at IS NULL AND o.session_id <> ${sessionId}
         AND o.session_id <> ALL(${held}::uuid[])
         AND coalesce(t.end_at, t.start_at, o.created_at) >= ${SessionLeftQuery.since(now)}
       ORDER BY at DESC, o.id LIMIT ${SessionLeftQuery.POOL}`;
    const owners = await this.tasks.chatOwners(spaceId, [
      ...new Set(rows.flatMap((r) => r.chat_id ?? [])),
    ]);
    return rows
      .filter((r) => {
        const owner = r.origin_kind === 'moda' ? owners.get(r.chat_id ?? '') : r.owner_id;
        return owner === mine.ownerId;
      })
      .map(({ id, text, at, origin }) => ({ id, text, at, origin }));
  }

  private static since(now: Date): Date {
    return new Date(now.getTime() - SessionRuleWordsQuery.DAYS * 86_400_000);
  }
}
