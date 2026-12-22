import {
  type PackFor,
  type PackSection,
  PlanLearn,
  PlanPack,
  type SectionCount,
} from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import { SessionBudgetQuery } from '../budget/session-budget.query';
import { SessionMarkQuery } from '../mark/session-mark.query';
import { SessionPrefQuery } from '../pref/session-pref.query';
import type { PlanPrefChoose } from '../session.tables';
import { SessionLexiconQuery } from './session-lexicon.query';
import type { SessionPlanStatsInput } from './session-plan.input';
import { type PlanMethodRow, type PlanStatsRow, SessionPlanStatsView } from './session-plan.view';

/** 칸 · 넣었는지마다 회차 수와 그 뒤 같은 일에서 읽힌 수 */
type CountRow = {
  section: PackSection;
  placed: boolean;
  n: number;
  read: number;
  dropped: number;
};

// context 계획 C3c의 칸 몫 배우기 (docs/세션.md 10장). 같은 공간 · 같은 일 종류의 최근 계획(plans.picks의 칸 · 단계)과
// 그 뒤 같은 일(task)에서 Moda가 session_read로 읽은 구간(uses via read)을 읽을 때 견준다. 표에 두지 않는다.
// 겹치면 읽힌 것: 같은 세션, 계획보다 늦게, 구간이 겹친다
@Injectable()
export class SessionLearnQuery extends BaseQuery {
  /** 볼 계획: 최근 며칠 · 몇 개 */
  private static readonly DAYS = 30;
  private static readonly PLANS = 200;

  /** 성적 화면 (주인): 칸마다 넣음 · 읽힘 · 비율 · 지금 몫, 놓친 읽기, 사전 */
  async stats(actor: Actor, req: SessionPlanStatsInput): Promise<SessionPlanStatsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const got = await SessionLearnQuery.countsOf(this.sql, spaceId, req.kind, 'score');
    const model = await SessionLearnQuery.countsOf(this.sql, spaceId, req.kind, 'model');
    const { shares, learned } = PlanLearn.shares(got.counts);
    const row: PlanStatsRow = {
      kind: req.kind,
      plans: got.plans,
      learned,
      sections: PlanPack.ORDER.map((s) => ({
        section: s,
        ...got.counts[s],
        dropped: got.counts[s].dropped ?? 0,
        rate: PlanLearn.rate(got.counts[s]),
        base: PlanPack.SHARE[s],
        share: shares[s],
      })),
      reads: got.reads,
      lexicon: await SessionLexiconQuery.top(this.sql, spaceId),
      choose: await SessionPrefQuery.chooseOf(this.sql, spaceId),
      methods: [SessionLearnQuery.method('model', model), SessionLearnQuery.method('score', got)],
      budget: await SessionBudgetQuery.statsOf(this.sql, spaceId, req.kind),
    };
    return new SessionPlanStatsView(row);
  }

  private static method(
    by: PlanPrefChoose,
    got: Awaited<ReturnType<typeof SessionLearnQuery.countsOf>>,
  ): PlanMethodRow {
    const all = Object.values(got.counts);
    return {
      by,
      plans: got.plans,
      empty: got.empty,
      placed: all.reduce((n, c) => n + c.placed, 0),
      read: all.reduce((n, c) => n + c.read, 0),
      extra: got.reads.missed + got.reads.outside,
    };
  }

  /** 계획에 쓸 몫: 점수로 고른 계획에서만 배운다 (빠른 모델은 칸도 스스로 정한다). 표본이 모자라면 기본 */
  static async sharesOf(sql: BaseQuery['sql'], spaceId: string, kind: PackFor) {
    return PlanLearn.shares((await SessionLearnQuery.countsOf(sql, spaceId, kind, 'score')).counts);
  }

  private static async countsOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    kind: PackFor,
    by: PlanPrefChoose,
  ) {
    const recent = sql`
      SELECT id, task_id, chat_id, created_at, picks FROM session.plans
       WHERE space_id = ${spaceId} AND task_id IS NOT NULL AND coalesce(signals->'pack'->>'for', 'chat') = ${kind}
         AND coalesce(signals->>'by', 'score') = ${by}
         AND created_at > now() - make_interval(days => ${SessionLearnQuery.DAYS})
       ORDER BY created_at DESC LIMIT ${SessionLearnQuery.PLANS}`;
    const rows = await sql<CountRow[]>`
      WITH r AS (${recent}), dm AS (${SessionMarkQuery.drops(sql, spaceId)}),
      pk AS (
        SELECT r.task_id, r.chat_id, r.created_at, (e->>'sessionId')::uuid AS sid, (e->>'n')::int AS tn,
               (e->>'from')::int AS f, (e->>'to')::int AS t,
               e->>'section' AS section, e->>'level' IS NOT NULL AS placed
          FROM r CROSS JOIN LATERAL jsonb_array_elements(r.picks) AS e
         WHERE e ? 'section'
      )
      SELECT section, placed, count(*)::int AS n,
             count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM session.uses u
                WHERE u.space_id = ${spaceId} AND u.via = 'read' AND u.task_id = pk.task_id
                  AND u.session_id = pk.sid AND u.at >= pk.created_at
                  AND u.seq_from <= pk.t AND u.seq_to >= pk.f))::int AS read,
             count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM dm WHERE dm.chat_id = pk.chat_id AND dm.session_id = pk.sid
                  AND (dm.n IS NULL OR dm.n = pk.tn) AND dm.created_at >= pk.created_at))::int AS dropped
        FROM pk GROUP BY section, placed`;
    const [reads] = await sql<{ plans: number; empty: number; total: number; outside: number }[]>`
      WITH r AS (${recent}),
      first AS (SELECT task_id, min(created_at) AS at FROM r GROUP BY task_id),
      picked AS (
        SELECT DISTINCT r.task_id, (e->>'sessionId')::uuid AS sid
          FROM r CROSS JOIN LATERAL jsonb_array_elements(r.picks) AS e
      )
      SELECT (SELECT count(*)::int FROM r) AS plans,
             (SELECT count(*)::int FROM r WHERE jsonb_array_length(picks) = 0) AS empty, count(u.id)::int AS total,
             count(u.id) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM picked p WHERE p.task_id = u.task_id AND p.sid = u.session_id))::int AS outside
        FROM first f JOIN session.uses u
          ON u.space_id = ${spaceId} AND u.via = 'read' AND u.task_id = f.task_id AND u.at >= f.at`;
    const counts = Object.fromEntries(
      PlanPack.ORDER.map((s) => [s, { placed: 0, read: 0, dropped: 0 }]),
    ) as Record<PackSection, SectionCount>;
    let missed = 0;
    for (const r of rows) {
      const c = counts[r.section];
      if (!c) continue;
      if (r.placed) {
        c.placed += r.n;
        c.read += r.read;
        c.dropped = (c.dropped ?? 0) + r.dropped;
      } else missed += r.read;
    }
    return {
      counts,
      plans: reads?.plans ?? 0,
      empty: reads?.empty ?? 0,
      reads: { total: reads?.total ?? 0, missed, outside: reads?.outside ?? 0 },
    };
  }
}
