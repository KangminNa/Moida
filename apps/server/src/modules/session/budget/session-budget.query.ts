import { type PackFor, PlanPack } from '@moida/transcript';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import type { PlanBudgetStats } from '../plan/session-plan.view';
import { SessionBudget } from './session-budget';
import { SessionBudgetView } from './session-budget.view';

// 지난 세션 묶음의 글자 예산 읽기 (C4b, docs/세션.md 10장). 화면은 계획 성적(plan-stats)의 budget으로 읽는다
@Injectable()
export class SessionBudgetQuery extends BaseQuery {
  private static readonly DAYS = 30;

  async budget(actor: Actor, kind: PackFor): Promise<SessionBudgetView> {
    actor.assertOwner();
    const now = await SessionBudgetQuery.nowOf(this.sql, actor.requireSpace(), kind);
    return new SessionBudgetView(kind, now);
  }

  static async nowOf(sql: BaseQuery['sql'], spaceId: string, kind: PackFor): Promise<number> {
    const [last] = await sql<{ budget: number }[]>`
      SELECT budget FROM session.plan_budgets WHERE space_id = ${spaceId} AND kind = ${kind}
       ORDER BY created_at DESC, id DESC LIMIT 1`;
    return last?.budget ?? PlanPack.BUDGET[kind];
  }

  /**
   * 지금 예산이 모자란지: 빠른 모델이 고르고 지금 예산으로 묶은 최근 계획 가운데, 긴 답까지 넣지 못한 회차를
   * Moda가 같은 일에서 다시 읽은 계획의 수. 긴 답까지 넣은 회차는 예산을 올려도 더 들어가지 않아 세지 않는다
   */
  static async statsOf(
    sql: BaseQuery['sql'],
    spaceId: string,
    kind: PackFor,
  ): Promise<PlanBudgetStats> {
    const now = await SessionBudgetQuery.nowOf(sql, spaceId, kind);
    const [row] = await sql<{ plans: number; short: number }[]>`
      SELECT count(*)::int AS plans,
             count(*) FILTER (WHERE EXISTS (
               SELECT 1 FROM jsonb_array_elements(p.picks) AS e
                 JOIN session.uses u ON u.space_id = p.space_id AND u.via = 'read' AND u.task_id = p.task_id
                  AND u.session_id = (e->>'sessionId')::uuid AND u.at >= p.created_at
                  AND u.seq_from <= (e->>'to')::int AND u.seq_to >= (e->>'from')::int
                WHERE e->>'level' IS DISTINCT FROM 'full'))::int AS short
        FROM session.plans p
       WHERE p.space_id = ${spaceId} AND p.task_id IS NOT NULL AND p.signals->>'by' = 'model'
         AND p.signals->'pack'->>'for' = ${kind} AND (p.signals->'pack'->>'budget')::int = ${now}
         AND jsonb_array_length(p.picks) > 0
         AND p.created_at > now() - make_interval(days => ${SessionBudgetQuery.DAYS})`;
    const { plans, short } = row ?? { plans: 0, short: 0 };
    return {
      now,
      base: PlanPack.BUDGET[kind],
      steps: [...PlanPack.STEPS[kind]],
      plans,
      short,
      suggest: SessionBudget.suggest(kind, now, plans, short),
    };
  }
}
