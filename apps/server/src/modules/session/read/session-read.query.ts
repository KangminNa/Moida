import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery, NotFound } from '../../platform';
import type { LineRow, SessionRow } from '../session.tables';
import type { SessionFindInput, SessionOutlineInput, SessionReadInput } from './session-read.input';
import {
  SessionFindView,
  type SessionHitRow,
  SessionLinesView,
  SessionOutlineView,
} from './session-read.view';

// 당겨 읽기 (S1c 2026-12-16, docs/세션.md 7장): Moda(작업 토큰)가 공간의 세션을 찾고 · 목차를 보고 · 줄 범위를 읽는다.
// 정리본 줄(lines)만 읽는다. 원본은 열지 않는다. 비밀값은 넣을 때 이미 지웠다
@Injectable()
export class SessionReadQuery extends BaseQuery {
  /** 찾은 세션마다 보일 찾은 줄 수 · 조각 길이 */
  private static readonly HITS = 3;
  private static readonly HIT_TEXT = 200;
  /** 목차의 줄 수 · 한 줄 길이 */
  private static readonly MARKS = 200;
  private static readonly MARK_TEXT = 120;
  /** 한 번에 돌려주는 글의 합 (줄 수 한도와 함께) */
  private static readonly READ_CHARS = 60_000;

  async find(actor: Actor, req: SessionFindInput): Promise<SessionFindView> {
    const spaceId = AgentActor.require(actor).spaceId;
    const sql = this.sql;
    const like = req.query === null ? null : `%${SessionReadQuery.escape(req.query)}%`;
    const rows = await sql<SessionHitRow[]>`
      SELECT s.id, s.origin, s.tool, s.title, s.cwd, s.branch, s.started_at, s.last_at, s.line_count,
             s.chat_id, s.parent_id, s.parent_kind,
             ${SessionReadQuery.signalsOf(sql)} AS signals,
             '[]'::jsonb AS hits
        FROM session.sessions s
       WHERE s.space_id = ${spaceId}
         ${req.tool === null ? sql`` : sql`AND s.tool = ${req.tool}`}
         ${req.origin === null ? sql`` : sql`AND s.origin = ${req.origin}`}
         ${req.chatId === null ? sql`` : sql`AND s.chat_id = ${req.chatId}`}
         ${req.cwd === null ? sql`` : sql`AND s.cwd LIKE ${`${SessionReadQuery.escape(req.cwd)}%`}`}
         ${req.since === null ? sql`` : sql`AND s.last_at >= ${req.since}`}
         ${
           req.signal === null
             ? sql``
             : sql`AND EXISTS (SELECT 1 FROM session.lines l
                    WHERE l.session_id = s.id AND l.role = 'signal' AND l.kind = ${req.signal})`
         }
         ${
           like === null
             ? sql``
             : sql`AND (s.title LIKE ${like} OR s.cwd LIKE ${like} OR s.branch LIKE ${like}
                    OR EXISTS (SELECT 1 FROM session.lines l WHERE l.session_id = s.id AND l.text LIKE ${like}))`
         }
       ORDER BY s.last_at DESC NULLS LAST, s.id DESC
       LIMIT ${req.limit}`;
    if (like === null || rows.length === 0) return new SessionFindView(rows);
    const hits = await sql<(Pick<LineRow, 'session_id' | 'seq' | 'text'> & { n: number })[]>`
      SELECT session_id, seq, text, n FROM (
        SELECT session_id, seq,
               regexp_replace(substr(text, greatest(1, strpos(text, ${req.query}) - 40),
                 ${SessionReadQuery.HIT_TEXT}), '\\s+', ' ', 'g') AS text,
               row_number() OVER (PARTITION BY session_id ORDER BY seq) AS n
          FROM session.lines
         WHERE session_id = ANY(${rows.map((r) => r.id)}::uuid[]) AND text LIKE ${like}) h
       WHERE n <= ${SessionReadQuery.HITS} ORDER BY session_id, seq`;
    return new SessionFindView(
      rows.map((r) => ({
        ...r,
        hits: hits.filter((h) => h.session_id === r.id).map((h) => ({ seq: h.seq, text: h.text })),
      })),
    );
  }

  async outline(actor: Actor, req: SessionOutlineInput): Promise<SessionOutlineView> {
    const spaceId = AgentActor.require(actor).spaceId;
    const head = await this.headOf(spaceId, req.sessionId);
    const children = await this.sql<Pick<SessionRow, 'id' | 'parent_kind' | 'title'>[]>`
      SELECT id, parent_kind, title FROM session.sessions
       WHERE space_id = ${spaceId} AND parent_id = ${req.sessionId} ORDER BY started_at, id LIMIT 50`;
    const marks = await this.sql<Pick<LineRow, 'seq' | 'at' | 'role' | 'kind' | 'text'>[]>`
      SELECT seq, at, role, kind, left(regexp_replace(text, '\\s+', ' ', 'g'), ${SessionReadQuery.MARK_TEXT}) AS text
        FROM session.lines
       WHERE session_id = ${req.sessionId} AND role IN ('user', 'summary', 'signal')
       ORDER BY seq LIMIT ${SessionReadQuery.MARKS + 1}`;
    return new SessionOutlineView(
      head,
      children,
      marks.slice(0, SessionReadQuery.MARKS),
      marks.length > SessionReadQuery.MARKS,
    );
  }

  async read(actor: Actor, req: SessionReadInput): Promise<SessionLinesView> {
    const spaceId = AgentActor.require(actor).spaceId;
    await this.headOf(spaceId, req.sessionId);
    const roles = req.roles === null ? null : [...req.roles];
    const rows = await this.sql<
      Pick<LineRow, 'seq' | 'at' | 'role' | 'kind' | 'tool_name' | 'text' | 'cut'>[]
    >`
      SELECT seq, at, role, kind, tool_name, text, cut FROM session.lines
       WHERE session_id = ${req.sessionId} AND seq BETWEEN ${req.fromSeq} AND ${req.toSeq}
         ${roles === null ? this.sql`` : this.sql`AND role = ANY(${roles}::text[])`}
       ORDER BY seq`;
    const [last] = await this.sql<{ seq: number | null }[]>`
      SELECT max(seq) AS seq FROM session.lines WHERE session_id = ${req.sessionId}`;
    let chars = 0;
    const kept = rows.filter((row, i) => {
      chars += row.text.length;
      return i === 0 || chars <= SessionReadQuery.READ_CHARS;
    });
    const cutAt = kept.length < rows.length ? rows[kept.length]?.seq : undefined;
    const end = last?.seq ?? 0;
    const next = cutAt ?? (req.toSeq < end ? req.toSeq + 1 : null);
    return new SessionLinesView(req.sessionId, kept, next);
  }

  /** 공간의 세션 하나 (없으면 404) */
  private async headOf(spaceId: string, sessionId: string): Promise<SessionHitRow> {
    const [row] = await this.sql<SessionHitRow[]>`
      SELECT id, origin, tool, title, cwd, branch, started_at, last_at, line_count, chat_id,
             parent_id, parent_kind, ${SessionReadQuery.signalsOf(this.sql)} AS signals, '[]'::jsonb AS hits
        FROM session.sessions s WHERE space_id = ${spaceId} AND id = ${sessionId}`;
    if (!row) throw new NotFound('세션을 찾을 수 없어요');
    return row;
  }

  /** 세션 s의 신호 종류마다 줄 수 */
  private static signalsOf(sql: BaseQuery['sql']) {
    return sql`coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (
      SELECT kind, count(*)::int AS n FROM session.lines
       WHERE session_id = s.id AND role = 'signal' GROUP BY kind) k), '{}'::jsonb)`;
  }

  private static escape(text: string): string {
    return text.replace(/[\\%_]/g, (c) => `\\${c}`);
  }
}
