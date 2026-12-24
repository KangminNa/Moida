import type { ForgeChecks } from './forge.gateway';
import type { MergePlanReason, MergePlanWaitFor } from './tables';

/** GitHub에서 읽은 PR의 지금 */
export type PullFacts = {
  readonly open: boolean;
  readonly headSha: string;
  /** 합칠 브랜치 */
  readonly base: string;
  /** false면 충돌. GitHub가 아직 셈하는 중이면 null */
  readonly mergeable: boolean | null;
  /** 해결되지 않은 줄 의견과 "변경 요청" */
  readonly blocking: number;
  readonly checks: ForgeChecks;
};

/** 예약과 이어 고치기의 지금 */
export type PlanAt = {
  /** 머지해도 되는 커밋 */
  readonly head: string;
  /** 저장소의 기준 브랜치 */
  readonly base: string;
  /** 그 커밋이 올라온 지 · 예약한 지 얼마나 됐나 */
  readonly headMs: number;
  readonly planMs: number;
  /** Moda가 고치는 중 · 그중 앱이 올리는 중 */
  readonly fixing: boolean;
  readonly pushing: boolean;
};

export type PlanStep =
  | { cancel: MergePlanReason }
  | { wait: MergePlanWaitFor; count: number }
  | { merge: true };

// 예약한 PR을 지금 머지해도 되는지 (O6c 2026-12-24, docs/허브.md 5y). AI 없이 규칙으로만
export class PlanPolicy {
  /** 새 커밋의 CI가 다 뜰 때까지 기다리는 시간. 이만큼 지나도 없으면 CI가 없는 저장소로 본다 */
  static readonly SETTLE_MS = 2 * 60_000;
  static readonly MAX_MS = 7 * 24 * 60 * 60_000;

  /** 방금 올라온 커밋인가: 검사가 아직 다 뜨지 않았을 수 있어 통과로 보지 않는다 (승인한 머지 · 예약 · 카드의 CI) */
  static early(headAt: Date): boolean {
    return Date.now() - headAt.getTime() < PlanPolicy.SETTLE_MS;
  }

  static next(seen: PullFacts, at: PlanAt): PlanStep {
    const wait = (what: MergePlanWaitFor, count = 0): PlanStep => ({ wait: what, count });
    if (!seen.open) return { cancel: 'closed' };
    if (seen.base !== at.base) return { cancel: 'other_base' };
    if (at.planMs > PlanPolicy.MAX_MS) return { cancel: 'expired' };
    // 앱이 올렸지만 아직 적지 않은 커밋일 수 있다
    if (seen.headSha !== at.head) return at.pushing ? wait('fixing') : { cancel: 'other_commit' };
    if (seen.mergeable === false) return { cancel: 'conflict' };
    if (at.fixing) return wait('fixing');
    if (seen.checks === 'failure') return wait('ci_failed');
    if (seen.blocking > 0) return wait('opinions', seen.blocking);
    if (seen.checks === 'pending' || at.headMs < PlanPolicy.SETTLE_MS) return wait('ci');
    if (seen.mergeable === null) return wait('checking');
    return { merge: true };
  }

  /** 머지하기 바로 전에 다시 읽은 것도 그대로인가. 닫힌 PR은 머지하는 쪽이 가린다 */
  static still(seen: PullFacts, head: string, base: string): boolean {
    if (!seen.open) return true;
    const passed = seen.checks === 'success' || seen.checks === 'none';
    const same = seen.headSha === head && seen.base === base;
    return same && seen.mergeable !== false && seen.blocking === 0 && passed;
  }

  /** 예약한 커밋에서 Moda의 고치기로 이어진 마지막 커밋. 사이에 다른 커밋이 끼면 거기서 멈춘다 */
  static reached(
    head: string,
    pushed: readonly { head_sha: string; pushed_sha: string | null }[],
  ): string {
    let at = head;
    for (const p of pushed) if (p.head_sha === at && p.pushed_sha) at = p.pushed_sha;
    return at;
  }
}
