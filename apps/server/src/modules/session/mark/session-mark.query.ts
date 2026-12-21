import { PlanPack } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, NotFound, RuleViolation } from '../../platform';
import type { MarkLogRow } from '../plan/session-plan.view';
import { SessionMarksView } from './session-mark.view';

/** 고치기의 대상: 세션의 회차 하나, 또는 세션 전체(n null) */
export type MarkKey = { sessionId: string; n: number | null };
/** 계획 하나에 걸리는 고치기: 뺄 것 · 넣을 것 (C4a) */
export type Steer = { drops: MarkKey[]; pins: MarkKey[] };

// 계획 칩의 고치기 읽기 (C4a, docs/세션.md 10장). 지금 걸린 것은 (대화, 세션, 회차)마다 마지막 줄이고 undo면 없다.
// 계획(SessionPlanQuery)은 대화의 고치기와 입력의 핀(사람이 @로 넣은 것)을 합쳐 쓴다. 입력의 핀이 먼저이고 빼기를 이긴다
@Injectable()
export class SessionMarkQuery extends BaseQuery {
  /** 그 대화에 지금 걸린 고치기 (주인) */
  async marks(actor: Actor, chatId: string): Promise<SessionMarksView> {
    actor.assertOwner();
    return new SessionMarksView(
      chatId,
      await SessionMarkQuery.ofChat(this.sql, actor.requireSpace(), chatId),
    );
  }

  /** 고칠 수 있는 세션인지: 공간에 없으면 404, 그 대화의 계획 · 읽기에 나오지 않았으면 422 not_in_chat */
  async assertMarkable(actor: Actor, chatId: string, sessionId: string): Promise<void> {
    actor.assertOwner();
    const place = await SessionMarkQuery.placeOf(this.sql, actor.requireSpace(), chatId, sessionId);
    if (place === 'missing') throw new NotFound('세션을 찾을 수 없어요');
    if (place === 'outside')
      throw new RuleViolation('이 대화의 계획에 없던 세션이에요').because('not_in_chat');
  }

  /** 대화에 지금 걸린 고치기 (만든 때 차례) */
  static async ofChat(
    sql: BaseQuery['sql'],
    spaceId: string,
    chatId: string,
  ): Promise<MarkLogRow[]> {
    return sql<MarkLogRow[]>`
      SELECT * FROM (
        SELECT DISTINCT ON (m.session_id, coalesce(m.n, 0))
               m.session_id, m.n, m.mark, m.created_at, coalesce(s.given_title, s.title) AS title
          FROM session.plan_marks m JOIN session.sessions s ON s.id = m.session_id
         WHERE m.space_id = ${spaceId} AND m.chat_id = ${chatId}
         ORDER BY m.session_id, coalesce(m.n, 0), m.created_at DESC, m.id DESC) last
       WHERE mark <> 'undo' ORDER BY created_at`;
  }

  /** 계획에 걸 것: 입력의 핀(3개까지) + 대화의 늘 넣기, 대화의 빼기 (입력의 핀과 겹치는 빼기는 뺀다) */
  static async steerOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    chatId: string | null,
    given: readonly MarkKey[],
  ): Promise<Steer> {
    const marks = chatId ? await SessionMarkQuery.ofChat(sql, spaceId, chatId) : [];
    const keyOf = (r: MarkLogRow): MarkKey => ({ sessionId: r.session_id, n: r.n });
    const same = (a: MarkKey, b: MarkKey) => a.sessionId === b.sessionId && a.n === b.n;
    const pins = [...given, ...marks.filter((m) => m.mark === 'pin').map(keyOf)]
      .filter((p, i, all) => all.findIndex((o) => same(o, p)) === i)
      .slice(0, PlanPack.PINS);
    const drops = marks
      .filter((m) => m.mark === 'drop')
      .map(keyOf)
      .filter(
        (d) => !given.some((p) => p.sessionId === d.sessionId && (d.n === null || p.n === d.n)),
      );
    return { drops, pins };
  }

  /** 지금 걸린 빼기 (대화 · 세션 · n · 만든 때): 배우기(C3c)가 WITH에 넣어 센다 */
  static drops(sql: BaseQuery['sql'], spaceId: string) {
    return sql`
      SELECT chat_id, session_id, n, created_at FROM (
        SELECT DISTINCT ON (chat_id, session_id, coalesce(n, 0)) chat_id, session_id, n, mark, created_at
          FROM session.plan_marks WHERE space_id = ${spaceId}
         ORDER BY chat_id, session_id, coalesce(n, 0), created_at DESC, id DESC) last
       WHERE mark = 'drop'`;
  }

  /** 뺀 회차인지 (세션 전체를 뺐으면 그 세션의 모든 회차) */
  static dropped(steer: Steer, p: { session_id: string; n: number }): boolean {
    return steer.drops.some((d) => d.sessionId === p.session_id && (d.n === null || d.n === p.n));
  }

  /**
   * 핀마다 넣을 회차 id: 회차를 집었으면 그 회차, 세션만이면 후보 가운데 그 세션의 가장 높은 점수, 없으면 마지막 회차.
   * 공간에 없는 세션 · 회차는 조용히 건너뛴다 (지워졌거나 잘못 적은 핀이 계획을 막지 않게)
   */
  static async pinTurns(
    sql: BaseQuery['sql'],
    spaceId: string,
    pins: readonly MarkKey[],
    scored: readonly { turn_id: string; session_id: string; n: number; score: number }[],
  ): Promise<string[]> {
    if (pins.length === 0) return [];
    const rows = await sql<{ id: string; session_id: string; want: number }[]>`
      SELECT DISTINCT ON (t.session_id, q.want) t.id, t.session_id, q.want
        FROM unnest(${pins.map((p) => p.sessionId)}::uuid[], ${pins.map((p) => p.n ?? 0)}::int[]) AS q(sid, want)
        JOIN session.turns t ON t.session_id = q.sid AND (q.want = 0 OR t.n = q.want)
        JOIN session.sessions s ON s.id = t.session_id
       WHERE s.space_id = ${spaceId}
       ORDER BY t.session_id, q.want, t.n DESC`;
    const out: string[] = [];
    for (const p of pins) {
      const got = rows.find((r) => r.session_id === p.sessionId && r.want === (p.n ?? 0));
      if (!got) continue;
      const best =
        p.n === null
          ? [...scored]
              .filter((s) => s.session_id === p.sessionId)
              .sort((a, b) => b.score - a.score)[0]?.turn_id
          : undefined;
      const id = best ?? got.id;
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  /** 고칠 세션이 공간에 있는지(없으면 missing) · 그 대화의 계획이나 읽기에 나왔는지(아니면 outside) */
  private static async placeOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    chatId: string,
    sessionId: string,
  ): Promise<'ok' | 'missing' | 'outside'> {
    const [found] = await sql<{ used: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM session.uses u
                      WHERE u.space_id = ${spaceId} AND u.chat_id = ${chatId} AND u.session_id = s.id)
          OR EXISTS (SELECT 1 FROM session.plans p, jsonb_array_elements(p.picks) e
                      WHERE p.space_id = ${spaceId} AND p.chat_id = ${chatId}
                        AND e->>'sessionId' = s.id::text) AS used
        FROM session.sessions s WHERE s.space_id = ${spaceId} AND s.id = ${sessionId}`;
    if (!found) return 'missing';
    return found.used ? 'ok' : 'outside';
  }
}
