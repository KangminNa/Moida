import { Rule, type Work } from '../../../apps/server/src/plugin-api';
import { mergePlans } from './schema';
import type { MergePlanReason, MergePlanRow } from './tables';

// 머지 예약(merge_plans) 줄 읽기 · 끝내기. 예약(merge-plans.ts)과 이어 고치기(repairs.ts · follow.ts) · 머지(merges.ts)가 함께 쓴다

export async function livePlan(work: Work, pullId: string): Promise<MergePlanRow | null> {
  const [plan] = await work.sql<MergePlanRow[]>`
    SELECT * FROM code_github.merge_plans
    WHERE pull_id = ${pullId} AND status IN ('waiting', 'merging') FOR UPDATE`;
  return plan ?? null;
}

/** 기다리던 예약을 취소한다. 취소한 것이 있으면 true */
export async function endPlan(
  work: Work,
  pullId: string,
  reason: MergePlanReason,
): Promise<boolean> {
  const plan = await livePlan(work, pullId);
  if (!plan) return false;
  await work.updateRows(
    mergePlans,
    { status: 'canceled', reason, updated_at: Rule.now },
    { id: plan.id },
  );
  return true;
}
