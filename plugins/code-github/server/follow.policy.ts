import { createHash } from 'node:crypto';
import type { FailedCheck } from './forge-check.gateway';
import type { PullRepairRow } from './tables';

/** Moda에게 맡길 것이거나, 이어 고치기를 멈추는 까닭 */
export type FollowPlan =
  | { checks: { name: string; output: string }[]; fingerprint: string; attempt: number }
  | { stop: 'not_code' | 'base_failing' | 'same_failure' | 'limit' };

// 떨어진 CI를 Moda에게 맡길지 정한다 (O6a 2026-12-23, docs/허브.md 5w). AI 없이 규칙으로만
export class FollowPolicy {
  static readonly MAX = 3;

  /** done: 켠 뒤로 올린 고치기, 최근 것부터 */
  static plan(
    failed: readonly FailedCheck[],
    done: readonly Pick<PullRepairRow, 'fingerprint'>[],
  ): FollowPlan {
    const code = failed.filter((c) => c.code);
    if (code.length === 0) return { stop: 'not_code' };
    const mine = code.filter((c) => !c.base);
    if (mine.length === 0) return { stop: 'base_failing' };
    const checks = mine.map(({ name, output }) => ({ name, output }));
    const fingerprint = FollowPolicy.fingerprint(checks);
    if (fingerprint !== '' && done[0]?.fingerprint === fingerprint) return { stop: 'same_failure' };
    if (done.length >= FollowPolicy.MAX) return { stop: 'limit' };
    return { checks, fingerprint, attempt: done.length + 1 };
  }

  /** 같은 실패인지 견주는 값. 돌 때마다 달라지는 숫자와 해시는 지운다. 읽은 출력이 없으면 빈 글 */
  static fingerprint(checks: readonly { name: string; output: string }[]): string {
    if (checks.every((c) => c.output === '')) return '';
    const text = checks
      .map(
        ({ name, output }) =>
          `${name}\n${output.replace(/\b[0-9a-f]{7,}\b/gi, '#').replace(/\d+/g, '#')}`,
      )
      .sort()
      .join('\n\n');
    return createHash('sha256').update(text).digest('hex');
  }
}
