import type { Proof, Routine, RoutineStep } from './routine-book';

// 정답지를 고친 기록과 되돌리기 (docs/허브.md 8r-3장). 고치기 바로 전의 차례 하나를 두고, 고친 까닭은 화면의 말로만 남긴다

/** 누가 고쳤나: 보여 줌 · 이어서 해 줌 · 말함 · 앱에서 누름 · 사람이 되돌림 · 두 번 막혀 되돌림 */
export type FixHow = 'shown' | 'continued' | 'said' | 'pressed' | 'undone' | 'failed';

export interface Fix {
  readonly at: string;
  readonly how: FixHow;
  readonly what: string;
}

/** 한 번 본 것. 한 번 더 보면 고친다 */
export interface Eyed {
  /** value: 늘 고르던 것을 바꿈 · field: 꼭 채울 칸은 아닌데 채움 · refused: 확인 창에서 거절함 (까닭을 모른다) */
  readonly kind: 'value' | 'field' | 'refused';
  /** 칸의 이름 */
  readonly on: string;
  readonly was?: string;
  readonly now?: string;
  readonly at: string;
}

export interface Before {
  readonly steps: readonly RoutineStep[];
  readonly proof?: Proof;
  readonly what: string;
  /** 고치며 새로 넣은 것. 되돌리면 다시 넣지 않는다 */
  readonly added: readonly string[];
}

type Patch = { [K in keyof Routine]?: Routine[K] | undefined };

const LOG_MAX = 12;

export function logged(r: Pick<Routine, 'fixes'>, fix: Fix): readonly Fix[] {
  return [fix, ...(r.fixes ?? [])].slice(0, LOG_MAX);
}

/** 고친 차례. 스스로 배워 고친 것은 한 번 해낼 때까지 fresh다 */
export function fixedPatch(
  r: Routine,
  steps: readonly RoutineStep[],
  fix: Fix,
  more: { readonly added?: readonly string[]; readonly fresh?: boolean; readonly proof?: Proof },
): Patch {
  const before: Before = {
    ...{ steps: r.steps, what: fix.what, added: more.added ?? [] },
    ...(r.proof ? { proof: r.proof } : {}),
  };
  return {
    ...{ steps, before, miss: 0, taught: true, full: undefined, stuck: undefined },
    fixes: logged(r, fix),
    fresh: more.fresh ? true : undefined,
    ...(more.proof ? { proof: more.proof } : {}),
  };
}

/** 앱에서 사람이 누른 것. 배워서 고친 것은 그대로 되돌릴 수 있고, 되돌려도 누른 것은 남는다 */
export function pressedPatch(r: Routine, steps: readonly (RoutineStep | null)[], fix: Fix): Patch {
  const at = (s: RoutineStep) => JSON.stringify(s);
  const now = new Map(r.steps.map((s, i) => [at(s), steps[i] ?? s]));
  const before = r.before && {
    ...r.before,
    steps: r.before.steps.map((s) => now.get(at(s)) ?? s),
  };
  return {
    ...{ steps: steps.filter((s) => s !== null), full: undefined, before },
    fixes: logged(r, fix),
  };
}

/** 고치기 바로 전으로. 돌아갈 것이 없으면 null */
export function undonePatch(r: Routine, at: string, how: 'undone' | 'failed'): Patch | null {
  const { before } = r;
  if (!before) return null;
  const what = how === 'undone' ? '되돌렸어요' : '고친 차례로 두 번 막혀서 되돌렸어요';
  return {
    ...{ steps: before.steps, proof: before.proof, miss: 0 },
    ...{ before: undefined, fresh: undefined, eyed: undefined },
    fixes: logged(r, { at, how, what: `${what}: ${before.what}` }),
    // 막혀서 되돌린 것은 사람이 다시 보여 주면 또 배운다
    ...(how === 'undone' ? { undone: [...new Set([...(r.undone ?? []), ...before.added])] } : {}),
  };
}
