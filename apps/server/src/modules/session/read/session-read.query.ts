import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseQuery, Database, NotFound, TeamPeople } from '../../platform';
import { SessionLinkQuery } from '../plan/session-link.query';
import type { LineRow, SessionRow } from '../session.tables';
import { SessionShareQuery } from '../share/session-share.query';
import {
  SessionFindInput,
  type SessionOutlineInput,
  type SessionReadInput,
  type SessionSourceInput,
} from './session-read.input';
import {
  SessionFindView,
  SessionFoldersView,
  type SessionHitRow,
  SessionLinesView,
  SessionOutlineView,
  SessionSourceView,
} from './session-read.view';
import { SessionTurnQuery } from './session-turn.query';

// 당겨 읽기 (S1c 2026-12-16, docs/세션.md 7장): Moda(작업 토큰)가 공간의 세션을 찾고 · 목차를 보고 · 줄 범위를 읽는다.
// 주인의 세션 화면(S1f)도 같은 읽기를 쓴다 (spaceOf: 작업 토큰 · 주인 · memory 기기(B1)).
// 정리본 줄(lines)만 읽는다. 원본은 열지 않는다. 비밀값은 넣을 때 이미 지웠다
@Injectable()
export class SessionReadQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly people: TeamPeople,
  ) {
    super(db);
  }

  /** 찾은 세션마다 보일 찾은 줄 수 · 조각 길이 */
  private static readonly HITS = 3;
  private static readonly HIT_TEXT = 200;
  /** 목차의 줄 수 · 한 줄 길이 */
  private static readonly MARKS = 200;
  private static readonly MARK_TEXT = 120;
  /** 한 번에 돌려주는 글의 합 (줄 수 한도와 함께) */
  private static readonly READ_CHARS = 60_000;
  /** 규칙 카드 (S1d): 사람 말 · compact 요약의 길이, 바꾼 파일 수 */
  private static readonly ASK_TEXT = 200;
  private static readonly SUMMARY_TEXT = 300;
  private static readonly FILES = 5;
  /** 목차의 이어진 세션 수 (C2) */
  private static readonly RELATED = 5;

  async find(actor: Actor, req: SessionFindInput): Promise<SessionFindView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const sql = this.sql;
    const hidden = await SessionShareQuery.hiddenFrom(sql, actor, spaceId);
    const like = req.query === null ? null : `%${SessionReadQuery.escape(req.query)}%`;
    const rows = await sql<SessionHitRow[]>`
      SELECT s.id, s.origin, s.tool, s.device_id, s.owner_id, coalesce(s.given_title, s.title) AS title, s.cwd, s.branch, s.started_at, s.last_at, s.line_count,
             coalesce(s.last_at, s.created_at) AS sort_at,
             s.chat_id, s.parent_id, s.parent_kind,
             ${SessionReadQuery.signalsOf(sql)} AS signals,
             '[]'::jsonb AS hits, ${SessionReadQuery.cardOf(sql)} AS card, '[]'::jsonb AS turns
        FROM session.sessions s
       WHERE s.space_id = ${spaceId} AND s.id <> ALL(${hidden}::uuid[])
         ${
           req.target === null
             ? sql``
             : sql`AND EXISTS (SELECT 1 FROM session.turn_targets tt
                    WHERE tt.session_id = s.id AND ${SessionTurnQuery.match(sql, req.target)})`
         }
         ${req.tool === null ? sql`` : sql`AND s.tool = ${req.tool}`}
         ${req.origin === null ? sql`` : sql`AND s.origin = ${req.origin}`}
         ${req.chatId === null ? sql`` : sql`AND s.chat_id = ${req.chatId}`}
         ${req.cwd === null ? sql`` : sql`AND s.cwd LIKE ${`${SessionReadQuery.escape(req.cwd)}%`}`}
         ${req.since === null ? sql`` : sql`AND s.last_at >= ${req.since}`}
         ${req.deviceId === null ? sql`` : sql`AND s.device_id = ${req.deviceId}`}
         ${req.before === null ? sql`` : sql`AND (coalesce(s.last_at, s.created_at), s.id) < (${req.before[0]}, ${req.before[1]})`}
         ${
           req.signal === null
             ? sql``
             : sql`AND EXISTS (SELECT 1 FROM session.lines l
                    WHERE l.session_id = s.id AND l.role = 'signal' AND l.kind = ${req.signal})`
         }
         ${
           like === null
             ? sql``
             : sql`AND (s.given_title LIKE ${like} OR s.title LIKE ${like} OR s.cwd LIKE ${like} OR s.branch LIKE ${like}
                    OR EXISTS (SELECT 1 FROM session.lines l WHERE l.session_id = s.id AND l.text LIKE ${like}))`
         }
       ORDER BY coalesce(s.last_at, s.created_at) DESC, s.id DESC
       LIMIT ${req.limit}`;
    const last = rows.at(-1);
    const next =
      last && rows.length === req.limit
        ? SessionFindInput.cursorAfter(last.sort_at, last.id)
        : null;
    if (rows.length === 0) return new SessionFindView(rows, next);
    const turns =
      req.target === null
        ? []
        : await this.turnHits(
            rows.map((r) => r.id),
            req,
          );
    const withTurns = rows.map((r) => ({
      ...r,
      turns: turns.filter((t) => t.session_id === r.id).map(({ n, ask, at }) => ({ n, ask, at })),
    }));
    if (like === null) return new SessionFindView(withTurns, next);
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
      withTurns.map((r) => ({
        ...r,
        hits: hits.filter((h) => h.session_id === r.id).map((h) => ({ seq: h.seq, text: h.text })),
      })),
      next,
    );
  }

  /** 같은 번호가 여러 기기에서 왔으면 마지막으로 이어진 것 */
  async source(actor: Actor, req: SessionSourceInput): Promise<SessionSourceView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const hidden = await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId);
    const [row] = await this.sql<Pick<SessionRow, 'id'>[]>`
      SELECT id FROM session.sessions
       WHERE space_id = ${spaceId} AND tool = ${req.tool} AND source_id = ${req.sourceId}
         AND id <> ALL(${hidden}::uuid[])
       ORDER BY last_at DESC NULLS LAST, id DESC LIMIT 1`;
    return new SessionSourceView(row?.id ?? null);
  }

  async outline(actor: Actor, req: SessionOutlineInput): Promise<SessionOutlineView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const hidden = await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId);
    const head = await this.headOf(spaceId, req.sessionId, hidden);
    const children = await this.sql<Pick<SessionRow, 'id' | 'parent_kind' | 'title'>[]>`
      SELECT id, parent_kind, coalesce(given_title, title) AS title FROM session.sessions
       WHERE space_id = ${spaceId} AND parent_id = ${req.sessionId} AND id <> ALL(${hidden}::uuid[]) ORDER BY started_at, id LIMIT 50`;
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
      await SessionTurnQuery.turnsOf(this.sql, req.sessionId),
      await SessionLinkQuery.relatedOf(
        this.sql,
        spaceId,
        req.sessionId,
        SessionReadQuery.RELATED,
        hidden,
      ),
    );
  }

  /** 대상으로 찾은 세션마다 그 대상에 손댄 회차 (최근 3개) */
  private turnHits(ids: readonly string[], req: SessionFindInput) {
    const target = req.target;
    if (target === null) return [];
    return this.sql<{ session_id: string; n: number; ask: string | null; at: Date | null }[]>`
      SELECT session_id, n, ask, at FROM (
        SELECT t.session_id, t.n, t.ask, coalesce(t.start_at, t.end_at) AS at,
               row_number() OVER (PARTITION BY t.session_id ORDER BY t.n DESC) AS r
          FROM session.turns t
         WHERE t.session_id = ANY(${ids as string[]}::uuid[])
           AND EXISTS (SELECT 1 FROM session.turn_targets tt
                        WHERE tt.turn_id = t.id AND ${SessionTurnQuery.match(this.sql, target)})) x
       WHERE r <= ${SessionReadQuery.HITS} ORDER BY session_id, n DESC`;
  }

  async read(actor: Actor, req: SessionReadInput): Promise<SessionLinesView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const hidden = await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId);
    const head = await this.headOf(spaceId, req.sessionId, hidden);
    const from = req.fromSeq ?? (await this.resumeSeq(req.sessionId));
    const to = req.endOf(from);
    const roles = req.roles === null ? null : [...req.roles];
    const rows = await this.sql<
      Pick<LineRow, 'seq' | 'at' | 'role' | 'kind' | 'tool_name' | 'text' | 'cut'>[]
    >`
      SELECT seq, at, role, kind, tool_name, text, cut FROM session.lines
       WHERE session_id = ${req.sessionId} AND seq BETWEEN ${from} AND ${to}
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
    const next = cutAt ?? (to < end ? to + 1 : null);
    const person = (await this.people.of(actor)).nameOf(head.owner_id);
    return new SessionLinesView(req.sessionId, kept, next, person);
  }

  private async resumeSeq(sessionId: string): Promise<number> {
    const [row] = await this.sql<{ seq: number }[]>`
      SELECT ${SessionReadQuery.resumeOf(this.sql, this.sql`${sessionId}::uuid`)} AS seq`;
    return row?.seq ?? 1;
  }

  /** 공간의 세션 하나 (없거나 이 요청자에게 숨긴 것이면 404) */
  /** 첫 초대 전에 보일 것 (O5a): 팀에 보일 세션의 수와 폴더마다 몇 개인지. 관리자만 */
  async folders(actor: Actor): Promise<SessionFoldersView> {
    actor.assertOwner();
    const rows = await this.sql<{ cwd: string | null; sessions: number }[]>`
      SELECT cwd, count(*)::int AS sessions FROM session.sessions
       WHERE space_id = ${actor.requireSpace()} GROUP BY cwd ORDER BY 2 DESC, 1`;
    return new SessionFoldersView(rows);
  }

  private async headOf(
    spaceId: string,
    sessionId: string,
    hidden: readonly string[],
  ): Promise<SessionHitRow> {
    const [row] = await this.sql<SessionHitRow[]>`
      SELECT id, origin, tool, device_id, owner_id, coalesce(given_title, title) AS title, coalesce(last_at, created_at) AS sort_at, cwd, branch, started_at, last_at, line_count, chat_id,
             parent_id, parent_kind, ${SessionReadQuery.signalsOf(this.sql)} AS signals, '[]'::jsonb AS hits,
             ${SessionReadQuery.cardOf(this.sql)} AS card, '[]'::jsonb AS turns
        FROM session.sessions s WHERE space_id = ${spaceId} AND id = ${sessionId}`;
    if (!row || hidden.includes(row.id)) throw new NotFound('세션을 찾을 수 없어요');
    return row;
  }

  /** 읽을 공간: 작업 토큰(Moda)이면 그 공간, 아니면 로그인한 사람만 */
  static spaceOf(actor: Actor): string {
    if (actor instanceof AgentActor) return AgentActor.require(actor).spaceId;
    // 기억 읽기 기기 (B1): 관리자가 memory를 켠 내 AI 도구. 그 기기의 공간만
    if (actor.kind === 'device' && actor.can(Actor.MEMORY)) return actor.requireSpace();
    // 팀의 세션은 로그인한 사람 모두가 본다 (O5a, docs/팀.md)
    actor.assertPerson();
    return actor.requireSpace();
  }

  /** 세션 s의 신호 종류마다 줄 수 */
  private static signalsOf(sql: BaseQuery['sql']) {
    return sql`coalesce((SELECT jsonb_object_agg(k.kind, k.n) FROM (
      SELECT kind, count(*)::int AS n FROM session.lines
       WHERE session_id = s.id AND role = 'signal' GROUP BY kind) k), '{}'::jsonb)`;
  }

  /**
   * 세션 s의 규칙 카드 (S1d, AI 없음): 첫 · 마지막 사람 말, 마지막 compact 요약의 앞, 바꾼 파일,
   * 이어 읽을 자리(마지막 compact 요약 줄, 없으면 1). 제목은 세션의 title(custom-title → ai-title → 첫 사람 말)
   */
  private static cardOf(sql: BaseQuery['sql']) {
    const ask = SessionReadQuery.ASK_TEXT;
    const line = (role: string, order: 'ASC' | 'DESC', size: number) =>
      sql`(SELECT left(regexp_replace(text, '\\s+', ' ', 'g'), ${size}) FROM session.lines
            WHERE session_id = s.id AND role = ${role} ORDER BY ${order === 'ASC' ? sql`seq` : sql`seq DESC`} LIMIT 1)`;
    return sql`jsonb_build_object(
      'firstAsk', ${line('user', 'ASC', ask)},
      'lastAsk', ${line('user', 'DESC', ask)},
      'lastSummary', ${line('summary', 'DESC', SessionReadQuery.SUMMARY_TEXT)},
      'filesChanged', coalesce((SELECT jsonb_agg(f.file ORDER BY f.last DESC) FROM (
        SELECT regexp_replace(text, '^\\S+\\s+', '') AS file, max(seq) AS last FROM session.lines
         WHERE session_id = s.id AND role = 'signal' AND kind = 'files_changed'
         GROUP BY 1 ORDER BY 2 DESC LIMIT ${SessionReadQuery.FILES}) f), '[]'::jsonb),
      'resumeSeq', ${SessionReadQuery.resumeOf(sql, sql`s.id`)})`;
  }

  /** 이어 읽을 자리: 마지막 compact 요약 줄 (없으면 1) */
  private static resumeOf(sql: BaseQuery['sql'], sessionId: ReturnType<BaseQuery['sql']>) {
    return sql`coalesce((SELECT max(seq) FROM session.lines
      WHERE session_id = ${sessionId} AND role = 'summary'), 1)`;
  }

  static escape(text: string): string {
    return text.replace(/[\\%_]/g, (c) => `\\${c}`);
  }
}
