import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { AppOutcomeListView, type OutcomeCount, type OutcomeFail } from '../script/script.view';
import type { AppOutcomeInput } from './app-note.input';

// 앱 · 사이트마다 화면 일의 성공 · 못 끝낸 까닭 (D1c-1 2026-12-24, docs/허브.md 5m장). 표를 따로 두지 않고
// script.end 사건의 did를 읽을 때 센다. 어느 앱인지 모르는 일은 앱마다의 셈에 넣지 않는다. 관리자만
@Injectable()
export class AppOutcomeQuery extends BaseQuery {
  private static readonly FAILS_MAX = 5;

  async list(actor: Actor, req: AppOutcomeInput): Promise<AppOutcomeListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const runs = this.sql`
      SELECT s.id, s.goal, s.task_id, s.created_at, e.data #>> '{did,why}' AS why,
        CASE WHEN e.data #> '{did,site}' IS NULL THEN h.os ELSE '' END AS os,
        coalesce(e.data #>> '{did,app}', '') AS app, coalesce(e.data #>> '{did,site}', '') AS site,
        (e.data #>> '{did,turns}')::int AS turns, (e.data #>> '{did,ms}')::int AS ms,
        coalesce((e.data #>> '{did,pressed}')::int, 0) AS pressed,
        coalesce((e.data #>> '{did,named}')::int, 0) AS named,
        coalesce((e.data #>> '{did,routine}')::int, 0) AS routine
      FROM hub.scripts s
      JOIN hub.hubs h ON h.id = s.hub_id
      JOIN hub.script_events e ON e.script_id = s.id AND e.kind = 'script.end'
      WHERE s.space_id = ${spaceId} AND s.created_at > now() - make_interval(days => ${req.days})
        AND coalesce(e.data #>> '{did,app}', e.data #>> '{did,site}') IS NOT NULL`;
    const [counts, fails, old] = await Promise.all([
      this.sql<OutcomeCount[]>`
        SELECT os, app, site, why, count(*)::int AS runs,
          round(avg(turns), 1)::float8 AS turns, round(avg(ms))::float8 AS ms,
          sum(pressed)::int AS pressed, sum(named)::int AS named,
          count(*) FILTER (WHERE routine > 0)::int AS routine_runs,
          round(avg(ms) FILTER (WHERE routine > 0))::float8 AS routine_ms,
          round(avg(ms) FILTER (WHERE routine = 0))::float8 AS plain_ms
        FROM (${runs}) r GROUP BY os, app, site, why ORDER BY app || site, os`,
      this.sql<OutcomeFail[]>`
        SELECT * FROM (
          SELECT os, app, site, why, id, goal, task_id, created_at,
            row_number() OVER (PARTITION BY os, app, site ORDER BY id DESC) AS nth
          FROM (${runs}) r WHERE why IS NOT NULL
        ) f WHERE nth <= ${AppOutcomeQuery.FAILS_MAX} ORDER BY id DESC`,
      this.sql<{ name: string }[]>`
        SELECT h.name FROM hub.scripts s
        JOIN hub.hubs h ON h.id = s.hub_id
        JOIN hub.script_events e ON e.script_id = s.id AND e.kind = 'script.end'
        WHERE s.space_id = ${spaceId} AND s.status = 'done' AND NOT s.dry_run
          AND s.created_at > now() - make_interval(days => ${req.days})
          AND s.script #>> '{steps,0,hand}' = 'desktop' AND s.script #>> '{steps,0,verb}' = 'do'
        GROUP BY h.id, h.name HAVING NOT bool_or(e.data ? 'did') ORDER BY h.name`,
    ]);
    return new AppOutcomeListView(
      req.days,
      counts,
      fails,
      old.map((o) => o.name),
    );
  }
}
