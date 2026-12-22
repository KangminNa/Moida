import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Forbidden, NotFound, RuleViolation } from '../../platform';
import type { SessionShareMarkInput } from './session-share.input';
import {
  SessionSharedView,
  SessionWithheldView,
  type SharedPlanRow,
  type WithheldRow,
} from './session-share.view';

// 사람의 AI 도구에 붙인 세션 (F3, docs/세션.md 11장). 막은 세션(withhold)은 기기의 모든 세션 읽기에서 빠진다:
// 읽기 Query마다 hiddenFrom으로 숨길 세션을 받아 거른다. 새 세션 읽기를 기기에 열 때도 반드시 이것을 부른다
@Injectable()
export class SessionShareQuery extends BaseQuery {
  private static readonly SHOWN = 20;
  private static readonly DAYS = 30;
  private static readonly TEXT = 200;

  /**
   * 이 요청자에게 숨길 세션: 기기면 막은 세션과 거기서 나온 세션(하위 에이전트 · 이어 연 것은 앞의 내용을 담는다).
   * 작업 토큰(Moda)과 관리자 화면은 빈 목록이다
   */
  static async hiddenFrom(sql: BaseQuery['sql'], actor: Actor, spaceId: string): Promise<string[]> {
    return actor.kind === 'device' ? SessionShareQuery.withheldOf(sql, spaceId) : [];
  }

  /** 막은 세션과 거기서 나온 세션 모두 */
  private static async withheldOf(sql: BaseQuery['sql'], spaceId: string): Promise<string[]> {
    const rows = await sql<{ id: string }[]>`
      WITH RECURSIVE held AS (
        SELECT session_id AS id FROM (${SessionShareQuery.last(sql, spaceId)}) m WHERE mark = 'withhold'
        UNION
        SELECT s.id FROM session.sessions s JOIN held h ON s.parent_id = h.id
         WHERE s.space_id = ${spaceId})
      SELECT id FROM held`;
    return rows.map((r) => r.id);
  }

  /** 이 기기가 최근에 붙인 것 (묶음에 실린 회차만) */
  async shared(actor: Actor): Promise<SessionSharedView> {
    const { spaceId, deviceId } = SessionShareQuery.deviceOf(actor);
    const hidden = await SessionShareQuery.withheldOf(this.sql, spaceId);
    const cut = SessionShareQuery.TEXT;
    const rows = await this.sql<SharedPlanRow[]>`
      SELECT p.id, p.created_at, p.client_session, left(p.request, ${cut}) AS request,
             (SELECT jsonb_agg(jsonb_build_object(
                'sessionId', s.id, 'n', (e->>'n')::int, 'title', left(coalesce(s.given_title, s.title), ${cut}),
                'ask', left(e->>'ask', ${cut}), 'at', e->>'at',
                'mark', CASE WHEN s.id = ANY(${hidden}::uuid[]) THEN 'withhold'
                             WHEN EXISTS (SELECT 1 FROM session.share_marks m
                                           WHERE m.plan_id = p.id AND m.mark = 'misfit'
                                             AND m.session_id = s.id AND m.n = (e->>'n')::int) THEN 'misfit' END)
                ORDER BY i)
                FROM jsonb_array_elements(p.picks) WITH ORDINALITY AS x(e, i)
                JOIN session.sessions s ON s.id = (e->>'sessionId')::uuid
               WHERE e->>'level' IS NOT NULL) AS picks
        FROM session.plans p
       WHERE p.space_id = ${spaceId} AND p.device_id = ${deviceId}
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.picks) e WHERE e->>'level' IS NOT NULL)
       ORDER BY p.created_at DESC, p.id DESC LIMIT ${SessionShareQuery.SHOWN}`;
    const [stats] = await this.sql<{ turns: number; misfits: number }[]>`
      WITH mine AS (SELECT id, picks FROM session.plans
                     WHERE space_id = ${spaceId} AND device_id = ${deviceId}
                       AND created_at > now() - make_interval(days => ${SessionShareQuery.DAYS}))
      SELECT (SELECT count(*)::int FROM mine, jsonb_array_elements(mine.picks) e
               WHERE e->>'level' IS NOT NULL) AS turns,
             (SELECT count(DISTINCT (m.plan_id, m.session_id, m.n))::int FROM mine
                JOIN session.share_marks m ON m.plan_id = mine.id AND m.mark = 'misfit') AS misfits`;
    return new SessionSharedView(rows, stats ?? { turns: 0, misfits: 0 });
  }

  /** 이 기기가 그 회차를 붙인 적이 있는지. 남의 계획 · 붙이지 않은 회차면 422 not_shared */
  async assertShared(actor: Actor, req: SessionShareMarkInput): Promise<void> {
    const { spaceId, deviceId } = SessionShareQuery.deviceOf(actor);
    const [found] = await this.sql`
      SELECT 1 FROM session.plans p, jsonb_array_elements(p.picks) e
       WHERE p.id = ${req.planId} AND p.space_id = ${spaceId} AND p.device_id = ${deviceId}
         AND e->>'sessionId' = ${req.sessionId.toLowerCase()} AND (e->>'n')::int = ${req.n}
         AND e->>'level' IS NOT NULL LIMIT 1`;
    if (!found) throw new RuleViolation('이 컴퓨터가 붙인 세션이 아니에요').because('not_shared');
  }

  /** 지금 보내지 않는 세션 (관리자의 세션 화면, 막은 것만. 하위 세션은 적지 않는다) */
  async withheld(actor: Actor): Promise<SessionWithheldView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return new SessionWithheldView(
      await this.sql<WithheldRow[]>`
        SELECT m.session_id, coalesce(s.given_title, s.title) AS title, s.tool, m.created_at AS at
          FROM (${SessionShareQuery.last(this.sql, spaceId)}) m
          JOIN session.sessions s ON s.id = m.session_id
         WHERE m.mark = 'withhold' ORDER BY m.created_at DESC, m.session_id`,
    );
  }

  /** 되돌릴 세션이 공간에 있는지 */
  async assertSession(actor: Actor, sessionId: string): Promise<void> {
    actor.assertOwner();
    const [found] = await this.sql`
      SELECT 1 FROM session.sessions WHERE space_id = ${actor.requireSpace()} AND id = ${sessionId}`;
    if (!found) throw new NotFound('세션을 찾을 수 없어요');
  }

  /** 붙이기는 기기의 일이다: 작업 토큰 · 주인에게는 기록이 없다 */
  static deviceOf(actor: Actor): { spaceId: string; deviceId: string } {
    if (actor.kind !== 'device' || !actor.can(Actor.MEMORY) || !actor.id)
      throw new Forbidden(Actor.MEMORY);
    return { spaceId: actor.requireSpace(), deviceId: actor.id };
  }

  /** 세션마다 withhold · undo의 마지막 줄 */
  private static last(sql: BaseQuery['sql'], spaceId: string) {
    return sql`
      SELECT DISTINCT ON (session_id) session_id, mark, created_at FROM session.share_marks
       WHERE space_id = ${spaceId} AND mark <> 'misfit'
       ORDER BY session_id, created_at DESC, id DESC`;
  }
}
