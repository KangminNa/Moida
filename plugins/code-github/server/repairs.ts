import { Rule, type Work } from '../../../apps/server/src/plugin-api';
import { tellStopped } from './follow-notes';
import type { PullSides } from './follow-views';
import { endPlan } from './plan-rows';
import { ReviewPolicy } from './review.policy';
import { pullRepairs, pulls, reviewItems } from './schema';
import type { MergePlanRow, PullRepairKind, PullRepairRow, PullRow } from './tables';

// 이어 고치기의 한 번(pull_repairs)을 다루는 곳. CI 실패(O6a, follow.ts)와 리뷰 의견(O6b, review.ts)이 함께 쓴다.
// 켜기 · 멈춘 까닭은 둘이 따로이고, 한 PR에서 고치는 것은 한 번에 하나다

export const LIVE = ['asked', 'fixing', 'pushing', 'held'];

const LANES = {
  ci: { on: 'followed_at', stop: 'follow_stop' },
  review: { on: 'review_followed_at', stop: 'review_stop' },
} as const;

export const isOn = (pull: PullRow, kind: PullRepairKind): boolean =>
  pull[LANES[kind].on] !== null && pull[LANES[kind].stop] === null;

export const requestOf = (repair: PullRepairRow): string => `${repair.kind}:${repair.id}`;

/** 그 이어 고치기를 켠 열린 PR (잠근다: 사람이 끄는 것과 겹치지 않게). kind가 없으면 켰는지 보지 않는다 */
export async function openPull(
  work: Work,
  id: string,
  kind?: PullRepairKind,
): Promise<PullRow | null> {
  const [pull] = await work.sql<PullRow[]>`
    SELECT * FROM code_github.pulls WHERE id = ${id} AND status = 'open' FOR UPDATE`;
  return pull && (!kind || isOn(pull, kind)) ? pull : null;
}

export async function liveRepair(work: Work, pullId: string): Promise<PullRepairRow | null> {
  const [repair] = await work.sql<PullRepairRow[]>`
    SELECT * FROM code_github.pull_repairs
    WHERE pull_id = ${pullId} AND status = ANY(${LIVE}::text[])`;
  return repair ?? null;
}

export async function mark(
  work: Work,
  repair: PullRepairRow,
  status: PullRepairRow['status'],
  more: Partial<Pick<PullRepairRow, 'pushed_sha' | 'task_id' | 'head_sha' | 'reason'>> = {},
): Promise<void> {
  if (repair.status === status && Object.keys(more).length === 0) return;
  await work.updateRows(pullRepairs, { status, ...more, updated_at: Rule.now }, { id: repair.id });
}

/** 고치기를 그만둔다. 맡겼던 의견은 다시 맡길 차례로 돌린다 */
export async function giveUp(work: Work, repair: PullRepairRow): Promise<void> {
  await mark(work, repair, 'stopped');
  if (repair.kind === 'review')
    await work.updateRows(
      reviewItems,
      { status: 'waiting', quiet_until: Rule.now, ...ReviewPolicy.EMPTY, updated_at: Rule.now },
      { repair_id: repair.id, status: 'asked' },
    );
}

/** 멈추고 알린다. 다시 켜기 전에는 아무것도 하지 않는다 */
export async function stop(
  work: Work,
  pull: PullRow,
  kind: PullRepairKind,
  repair: PullRepairRow | null,
  why: string,
): Promise<void> {
  if (repair) await giveUp(work, repair);
  await work.updateRows(pulls, { [LANES[kind].stop]: why }, { id: pull.id });
  await tellStopped(work, pull, kind, why, await endPlan(work, pull.id, 'stopped'));
}

/** PR마다 켠 뒤의 마지막 고치기, 종류마다. 그리고 마지막 머지 예약 (콘솔) */
export async function sidesOf(
  work: Work,
  rows: readonly PullRow[],
): Promise<Map<string, PullSides>> {
  const ids = rows.map((r) => r.id);
  const last = new Map<string, PullSides>();
  if (ids.length === 0) return last;
  const found = await work.sql<PullRepairRow[]>`
    SELECT DISTINCT ON (f.pull_id, f.kind) f.* FROM code_github.pull_repairs f
    JOIN code_github.pulls p ON p.id = f.pull_id
    WHERE f.pull_id = ANY(${ids}::uuid[])
      AND f.created_at >= CASE f.kind WHEN 'ci' THEN p.followed_at ELSE p.review_followed_at END
    ORDER BY f.pull_id, f.kind, f.id DESC`;
  for (const repair of found)
    last.set(repair.pull_id, { ...last.get(repair.pull_id), [repair.kind]: repair });
  const plans = await work.sql<MergePlanRow[]>`
    SELECT DISTINCT ON (pull_id) * FROM code_github.merge_plans
    WHERE pull_id = ANY(${ids}::uuid[]) ORDER BY pull_id, id DESC`;
  for (const plan of plans) last.set(plan.pull_id, { ...last.get(plan.pull_id), plan });
  return last;
}
