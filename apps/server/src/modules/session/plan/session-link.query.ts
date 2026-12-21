import { PlanScore, type TargetKind } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { SessionReadQuery } from '../read/session-read.query';
import type { SessionRelatedInput, SessionUsesInput } from './session-plan.input';
import {
  type PlanLogRow,
  type RelatedRow,
  SessionRelatedView,
  SessionUsesView,
  type UseLogRow,
} from './session-plan.view';

// 세션 사이의 관계 (context 계획 C2, docs/세션.md 10장). 표에 두지 않고 읽을 때 셈한다:
//   read   : 같은 대화에서 함께 읽힌 세션 · 그 대화의 Moda 세션 (session.uses의 read, 대화마다 2)
//   target : 겹친 대상의 IDF 합 (command ×0.3). 흔한 대상은 0에 가깝다
@Injectable()
export class SessionLinkQuery extends BaseQuery {
  /** 대상 무게를 셀 때 흔한 대상은 건너뛴다 (그 대상을 쓴 세션 수) */
  private static readonly DF_MAX = 50;
  private static readonly READ_WEIGHT = 2;
  private static readonly REASONS = 5;

  async related(actor: Actor, req: SessionRelatedInput): Promise<SessionRelatedView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const [found] = await this.sql`
      SELECT 1 FROM session.sessions WHERE space_id = ${spaceId} AND id = ${req.sessionId}`;
    if (!found) throw new NotFound('세션을 찾을 수 없어요');
    return new SessionRelatedView(
      req.sessionId,
      await SessionLinkQuery.relatedOf(this.sql, spaceId, req.sessionId, req.limit),
    );
  }

  /** 대화 하나에서 Moda가 고른 계획 · 본 구간 (주인의 화면: 대화 아래 "본 세션") */
  async uses(actor: Actor, req: SessionUsesInput): Promise<SessionUsesView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const plans = await this.sql<PlanLogRow[]>`
      SELECT id, created_at, request, picks FROM session.plans
       WHERE space_id = ${spaceId} AND chat_id = ${req.chatId}
       ORDER BY created_at DESC LIMIT 50`;
    const uses = await this.sql<UseLogRow[]>`
      SELECT u.session_id, coalesce(s.given_title, s.title) AS title, u.seq_from, u.seq_to, u.via, u.at
        FROM session.uses u JOIN session.sessions s ON s.id = u.session_id
       WHERE u.space_id = ${spaceId} AND u.chat_id = ${req.chatId}
       ORDER BY u.at DESC LIMIT 200`;
    return new SessionUsesView(plans, uses);
  }

  /** 이어진 세션 (점수 순). 목차(outline)도 위 5개를 싣는다 */
  static async relatedOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    sessionId: string,
    limit: number,
  ): Promise<RelatedRow[]> {
    const score = new Map<string, { score: number; reasons: string[] }>();
    const add = (id: string, value: number, reason: string) => {
      const cur = score.get(id) ?? { score: 0, reasons: [] };
      cur.score += value;
      if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
      score.set(id, cur);
    };

    // read: 이 세션을 읽은 대화(또는 이 세션이 Moda 세션인 대화)에서 읽힌 세션 · 그 대화의 Moda 세션
    const reads = await sql<{ session_id: string; chats: number }[]>`
      WITH chats AS (
        SELECT DISTINCT chat_id FROM session.uses
         WHERE space_id = ${spaceId} AND session_id = ${sessionId} AND via = 'read' AND chat_id IS NOT NULL
        UNION
        SELECT chat_id FROM session.sessions
         WHERE space_id = ${spaceId} AND id = ${sessionId} AND origin = 'moda' AND chat_id IS NOT NULL)
      SELECT x.session_id, count(DISTINCT x.chat_id)::int AS chats FROM (
        SELECT u.session_id, u.chat_id FROM session.uses u JOIN chats c ON c.chat_id = u.chat_id
         WHERE u.space_id = ${spaceId} AND u.via = 'read'
        UNION ALL
        SELECT s.id, s.chat_id FROM session.sessions s JOIN chats c ON c.chat_id = s.chat_id
         WHERE s.space_id = ${spaceId} AND s.origin = 'moda') x
       WHERE x.session_id <> ${sessionId}
       GROUP BY x.session_id`;
    for (const r of reads) add(r.session_id, SessionLinkQuery.READ_WEIGHT * r.chats, 'read');

    // target: 겹친 드문 대상
    const [count] = await sql<{ n: number }[]>`
      SELECT count(DISTINCT t.session_id)::int AS n
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id WHERE s.space_id = ${spaceId}`;
    const shared = await sql<{ session_id: string; kind: TargetKind; key: string; df: number }[]>`
      WITH mine AS (
        SELECT DISTINCT tt.kind, tt.key FROM session.turn_targets tt
          JOIN session.turns t ON t.id = tt.turn_id WHERE t.session_id = ${sessionId} LIMIT 300),
      df AS (
        SELECT m.kind, m.key, count(DISTINCT t.session_id)::int AS df FROM mine m
          JOIN session.turn_targets tt ON tt.kind = m.kind AND tt.key = m.key
          JOIN session.turns t ON t.id = tt.turn_id
          JOIN session.sessions s ON s.id = t.session_id
         WHERE s.space_id = ${spaceId}
         GROUP BY m.kind, m.key HAVING count(DISTINCT t.session_id) <= ${SessionLinkQuery.DF_MAX})
      SELECT DISTINCT t.session_id, d.kind, d.key, d.df FROM df d
        JOIN session.turn_targets tt ON tt.kind = d.kind AND tt.key = d.key
        JOIN session.turns t ON t.id = tt.turn_id
        JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId} AND t.session_id <> ${sessionId}`;
    for (const r of shared)
      add(
        r.session_id,
        PlanScore.weightOf(r.kind) * PlanScore.idf(count?.n ?? 0, r.df),
        `${r.kind}:${r.key}`,
      );

    const top = [...score.entries()].sort((a, b) => b[1].score - a[1].score).slice(0, limit);
    if (top.length === 0) return [];
    const heads = await sql<{ id: string; title: string | null; last_at: Date | null }[]>`
      SELECT id, coalesce(given_title, title) AS title, last_at FROM session.sessions
       WHERE space_id = ${spaceId} AND id = ANY(${top.map(([id]) => id)}::uuid[])`;
    return top.map(([id, s]) => {
      const head = heads.find((h) => h.id === id);
      return {
        session_id: id,
        title: head?.title ?? null,
        last_at: head?.last_at ?? null,
        score: s.score,
        reasons: s.reasons.slice(0, SessionLinkQuery.REASONS),
      };
    });
  }
}
