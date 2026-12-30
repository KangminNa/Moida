import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseEntity,
  BaseQuery,
  NotFound,
  type PastOrigin,
  type PastSession,
  type PastTurn,
  RuleViolation,
} from '../../platform';
import type { SessionRow, TurnRow } from '../session.tables';
import { SessionReadQuery } from './session-read.query';

type HeadRow = Pick<
  SessionRow,
  'id' | 'owner_id' | 'cwd' | 'branch' | 'device_id' | 'last_at' | 'parent_kind' | 'origin' | 'tool'
> & { title: string | null; turns: number };

// 이어받을 세션 (platform PastSessions, O5c 2026-12-23, docs/팀.md 8장): 사람이 직접 쓴 Claude Code · Codex 세션의 회차를 정리본에서 읽는다
@Injectable()
export class SessionPastQuery extends BaseQuery {
  async head(actor: Actor, id: string): Promise<PastSession> {
    const [row] = await this.sql<HeadRow[]>`
      SELECT id, owner_id, cwd, branch, device_id, last_at, parent_kind, origin, tool,
             coalesce(given_title, title) AS title,
             (SELECT coalesce(max(n), 0)::int FROM session.turns WHERE session_id = s.id) AS turns
        FROM session.sessions s
       WHERE space_id = ${SessionReadQuery.spaceOf(actor)} AND id = ${id}`;
    if (!row) throw new NotFound('세션을 찾을 수 없어요');
    if (row.origin === 'moda' || row.parent_kind === 'subagent')
      throw new RuleViolation(
        row.origin === 'moda'
          ? 'Moda의 세션은 그 대화에서 이어받아요'
          : '하위 에이전트의 세션은 이어받을 수 없어요',
      ).because('not_takeable');
    const { title, cwd, branch, turns } = row;
    return {
      id,
      title,
      cwd,
      branch,
      turns,
      tool: row.tool,
      ownerId: row.owner_id,
      deviceId: row.device_id,
      lastAt: row.last_at,
    };
  }

  async nameOf(
    spaceId: string,
    id: string,
  ): Promise<Pick<PastSession, 'title' | 'ownerId'> | null> {
    const [row] = await this.sql<Pick<HeadRow, 'title' | 'owner_id'>[]>`
      SELECT coalesce(given_title, title) AS title, owner_id FROM session.sessions
       WHERE space_id = ${spaceId} AND id = ${id}`;
    return row ? { title: row.title, ownerId: row.owner_id } : null;
  }

  async originOf(spaceId: string, id: string): Promise<PastOrigin | null> {
    const [row] = await this.sql<
      Pick<SessionRow, 'tool' | 'source_id' | 'owner_id' | 'device_id'>[]
    >`
      SELECT tool, source_id, owner_id, device_id FROM session.sessions
       WHERE space_id = ${spaceId} AND id = ${id} AND origin <> 'moda'
         AND parent_kind IS DISTINCT FROM 'subagent'`;
    return row
      ? {
          tool: row.tool,
          sourceId: row.source_id,
          ownerId: row.owner_id,
          deviceId: row.device_id,
        }
      : null;
  }

  async keptBy(
    spaceId: string,
    chatId: string,
  ): Promise<{ tool: string; file: string; at: Date | null } | null> {
    const [row] = await this.sql<Pick<SessionRow, 'tool' | 'file_key' | 'last_at'>[]>`
      SELECT tool, file_key, last_at FROM session.sessions
       WHERE space_id = ${spaceId} AND chat_id = ${chatId} AND origin = 'moda'
         AND parent_kind IS DISTINCT FROM 'subagent'
       ORDER BY last_at DESC NULLS LAST, id DESC LIMIT 1`;
    return row ? { tool: row.tool, file: row.file_key, at: row.last_at } : null;
  }

  async turns(id: string, to: number, count: number, cut: number): Promise<PastTurn[]> {
    if (count <= 0) return [];
    const rows = await this.sql<
      (Pick<TurnRow, 'id' | 'n' | 'ask'> & {
        at: Date | null;
        said: string | null;
        answer: string | null;
      })[]
    >`
      SELECT t.id, t.n, t.ask, coalesce(t.start_at, t.end_at) AS at, said.text AS said, last.text AS answer
        FROM session.turns t
        LEFT JOIN LATERAL (SELECT left(l.text, ${cut}) AS text FROM session.lines l
          WHERE l.session_id = t.session_id AND l.seq BETWEEN t.seq_from AND t.seq_to
            AND l.role = 'user' AND l.kind = 'say' ORDER BY l.seq LIMIT 1) said ON true
        LEFT JOIN LATERAL (SELECT left(l.text, ${cut}) AS text FROM session.lines l
          WHERE l.session_id = t.session_id AND l.seq BETWEEN t.seq_from AND t.seq_to
            AND l.role = 'assistant' AND l.kind = 'say' ORDER BY l.seq DESC LIMIT 1) last ON true
       WHERE t.session_id = ${id} AND t.n <= ${to} AND t.n > ${to - count}
       ORDER BY t.n`;
    return rows.map((r) => ({
      n: r.n,
      at: r.at,
      heardAt: BaseEntity.bornAt(r.id),
      ask: r.said ?? r.ask ?? '',
      answer: r.answer ?? '',
    }));
  }
}
