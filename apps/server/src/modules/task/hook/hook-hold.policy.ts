import { RuleViolation } from '../../platform';
import type { HookToolRule } from './hook-rules.policy';

// 저장소 파일의 before_tool 규칙은 더하기 · 조이기만 저절로 된다 (원칙 7, 2026-12-25). 상태 없음.
// repo_hooks_save는 작업 토큰으로 오므로 일하는 AI도 부를 수 있다: 새 선언에서 빠지거나 풀린(block → ask) 규칙은
// held로 남겨 계속 지키고, 관리자가 프로젝트의 훅 칸에서 빼야 없어진다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. HookSet이 쓴다
export class HookHold {
  /** 사람을 기다리는 규칙의 한도. 규칙을 더했다 빼기를 거듭해 끝없이 쌓지 못하게 */
  static readonly MAX = 40;

  /** 앞에서 지키던 규칙 가운데 새 규칙이 그만큼 지키지 않는 것 */
  static held(
    before: readonly HookToolRule[],
    after: readonly HookToolRule[],
  ): readonly HookToolRule[] {
    const kept = new Map<string, HookToolRule>();
    for (const rule of before) {
      const same = after.filter((r) => HookHold.key(r) === HookHold.key(rule));
      if (same.some((r) => r.action === 'block' || rule.action === 'ask')) continue;
      const known = kept.get(HookHold.key(rule));
      if (known?.action !== 'block') kept.set(HookHold.key(rule), rule);
    }
    if (kept.size > HookHold.MAX)
      throw new RuleViolation(
        `빼기를 기다리는 규칙이 ${HookHold.MAX}개를 넘었어요. 프로젝트의 훅에서 먼저 정리해 주세요`,
      );
    return [...kept.values()];
  }

  /** 같은 규칙인가: 도구 · 조건 (키 순서 무관). 까닭 글은 고쳐도 된다 */
  private static key(rule: HookToolRule): string {
    const match = Object.entries(rule.match ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
    return JSON.stringify([rule.tool, match]);
  }
}
