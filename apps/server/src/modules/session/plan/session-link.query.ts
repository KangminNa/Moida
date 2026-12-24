import { PlanSpread } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound } from '../../platform';
import { SessionMarkQuery } from '../mark/session-mark.query';
import { SessionReadQuery } from '../read/session-read.query';
import { SessionShareQuery } from '../share/session-share.query';
import { type SessionEdge, SessionEdgeQuery } from './session-edge.query';
import type { SessionRelatedInput, SessionUsesInput } from './session-plan.input';
import {
  type PlanLogRow,
  type RelatedRow,
  SessionRelatedView,
  SessionUsesView,
  type UseLogRow,
} from './session-plan.view';

// 세션 사이의 관계 (context 계획 C2 · C3a, docs/세션.md 10장). 표에 두지 않고 읽을 때 셈한다 (SessionEdgeQuery):
//   parent · chat · read(함께 읽힘, 대화 수 2까지) · target(겹친 드문 대상의 IDF 합) · ask(질문 윤곽 겹침)
//   점수 = Σ PlanSpread.WEIGHT[종류] × 세기
@Injectable()
export class SessionLinkQuery extends BaseQuery {
  private static readonly REASONS = 5;

  async related(actor: Actor, req: SessionRelatedInput): Promise<SessionRelatedView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const hidden = await SessionShareQuery.hiddenFrom(this.sql, actor, spaceId);
    const [found] = await this.sql`
      SELECT 1 FROM session.sessions WHERE space_id = ${spaceId} AND id = ${req.sessionId}`;
    if (!found || hidden.includes(req.sessionId.toLowerCase()))
      throw new NotFound('세션을 찾을 수 없어요');
    return new SessionRelatedView(
      req.sessionId,
      await SessionLinkQuery.relatedOf(this.sql, spaceId, req.sessionId, req.limit, hidden),
    );
  }

  /** 대화 하나에서 Moda가 고른 계획 · 본 구간 · 사람의 고치기 (주인의 화면: 대화 아래 계획 칩, C4a) */
  async uses(actor: Actor, req: SessionUsesInput): Promise<SessionUsesView> {
    const spaceId = SessionReadQuery.spaceOf(actor);
    const plans = await this.sql<PlanLogRow[]>`
      SELECT id, created_at, request, reading, picks FROM session.plans
       WHERE space_id = ${spaceId} AND chat_id = ${req.chatId}
       ORDER BY created_at DESC LIMIT 50`;
    const uses = await this.sql<UseLogRow[]>`
      SELECT u.session_id, coalesce(s.given_title, s.title) AS title, u.seq_from, u.seq_to, u.via, u.at
        FROM session.uses u JOIN session.sessions s ON s.id = u.session_id
       WHERE u.space_id = ${spaceId} AND u.chat_id = ${req.chatId}
       ORDER BY u.at DESC LIMIT 200`;
    return new SessionUsesView(
      plans,
      uses,
      await SessionMarkQuery.ofChat(this.sql, spaceId, req.chatId),
    );
  }

  /** 까닭: parent · chat · read, 겹친 대상("file:a.ts"), 비슷한 질문("ask:배포 · 캐시") */
  private static reasonsOf(e: SessionEdge): string[] {
    if (e.kind === 'target') return e.keys;
    if (e.kind === 'ask') return [`ask:${e.keys.slice(0, 3).join(' · ')}`];
    return [e.kind];
  }

  /** 이어진 세션 (점수 순). 목차(outline)도 위 5개를 싣는다 */
  static async relatedOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    sessionId: string,
    limit: number,
    hidden: readonly string[],
  ): Promise<RelatedRow[]> {
    const score = new Map<string, { score: number; reasons: string[] }>();
    const [count] = await sql<{ n: number }[]>`
      SELECT count(DISTINCT t.session_id)::int AS n
        FROM session.turns t JOIN session.sessions s ON s.id = t.session_id WHERE s.space_id = ${spaceId}`;
    for (const e of await SessionEdgeQuery.bySession(sql, spaceId, [sessionId], count?.n ?? 0)) {
      if (e.b === sessionId || hidden.includes(e.b)) continue;
      const cur = score.get(e.b) ?? { score: 0, reasons: [] };
      cur.score += PlanSpread.WEIGHT[e.kind] * e.strength;
      for (const reason of SessionLinkQuery.reasonsOf(e))
        if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
      score.set(e.b, cur);
    }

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
