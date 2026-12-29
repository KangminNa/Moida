import type { Lane } from './acting-lock';
import type { Hands } from './hands';
import { type CopyFolder, Permits } from './permits';
import type { ScriptSpec, StepSpec } from './script';

/** 이 스크립트가 설 줄 (docs/허브.md 5d-2장). owner는 화면을 빌릴 작업 */
export function laneOf(
  steps: readonly StepSpec[],
  scope: ScriptSpec['scope'],
  hands: Hands,
  copies: readonly CopyFolder[],
  owner: string,
): Lane {
  // intent는 무엇을 할지 모른다: 범위의 손을 다 쓸 수 있다고 본다
  const used = new Set(steps.flatMap((s) => (s.kind === 'exact' ? [s.hand] : scope.hands)));
  const screen = used.has('desktop') ? owner : null;
  if (screen !== null && used.size === 1) return { copy: null, screen, all: false };
  const copy = screen === null ? copyOf(steps, hands, copies) : null;
  return { copy, screen, all: copy === null };
}

/** 모든 단계가 한 사본 안의 일이면 그 사본 */
function copyOf(
  steps: readonly StepSpec[],
  hands: Hands,
  copies: readonly CopyFolder[],
): string | null {
  const paths: string[] = [];
  for (const step of steps) {
    if (step.kind !== 'exact') return null;
    const args = step.args ?? {};
    const target = hands.verb(step.hand, step.verb)?.target(args) ?? null;
    if (target === null) return null;
    paths.push(target);
    // 옮기기는 갈 곳도 본다
    if (step.hand === 'files' && step.verb === 'move') paths.push(String(args.to));
  }
  const inside = (copy: CopyFolder) =>
    paths.every((path) => Permits.covers('files', Permits.targetOf('files', copy.path), path));
  return copies.find(inside)?.path ?? null;
}
