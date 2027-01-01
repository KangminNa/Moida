import type { RoutineStep } from '../routine-book';
import { EACH, UNREAD } from './teach-steps';

// 보여 준 차례를 말로 고치기 (docs/허브.md 8r-2장): 늘 같게 · 할 때마다 정함 · 빼기 · 못 읽은 이름 알려 주기

export interface TeachChange {
  /** 몇 번째 동작인가 (1부터, 고치기 전의 번호) */
  readonly n: number;
  readonly to: 'each' | 'same' | 'drop' | 'name';
  /** same이면 늘 고를 것이나 늘 쓸 글, name이면 이름 */
  readonly text?: string;
}

/** 고칠 수 없는 것. message는 그대로 보인다 */
export class TeachWrong extends Error {}

export const FIXES: readonly TeachChange['to'][] = ['each', 'same', 'drop', 'name'];
const TEXT_MAX = 200;
const NAME_MAX = 40;

/** 번호마다 고친 차례. 뺀 것은 null이라 자리가 밀리지 않는다 */
export function fixSteps(
  steps: readonly RoutineStep[],
  changes: readonly TeachChange[],
): (RoutineStep | null)[] {
  const out: (RoutineStep | null)[] = [...steps];
  for (const { n, to, text = '' } of changes) {
    const was = out[n - 1];
    if (!was) throw new TeachWrong(`${n}번 동작이 없어요. 모두 ${steps.length}개예요`);
    const words = text.trim();
    if (to === 'drop') out[n - 1] = null;
    else if (to === 'each') out[n - 1] = each(was, n);
    else if (to === 'same') out[n - 1] = same(was, n, words);
    else out[n - 1] = named(was, n, words);
  }
  if (out.every((s) => s === null)) throw new TeachWrong('모두 빼면 남는 동작이 없어요');
  return out;
}

function each(s: RoutineStep, n: number): RoutineStep {
  if ('type' in s) return { type: s.type };
  if (!('press' in s)) throw new TeachWrong(`${n}번은 할 때마다 정할 것이 없어요`);
  if (s.each) return s;
  const { press: was, as: _as, row: _row, ...rest } = s;
  return { ...rest, press: EACH, each: true, ...(was === UNREAD ? {} : { was }) };
}

function same(s: RoutineStep, n: number, text: string): RoutineStep {
  if ('type' in s) {
    if (!text) throw new TeachWrong(`${n}번에 늘 쓸 글이 필요해요`);
    if (text.length > TEXT_MAX) throw new TeachWrong(`늘 쓸 글은 ${TEXT_MAX}자까지예요`);
    return { type: s.type, always: text };
  }
  if (!('press' in s)) throw new TeachWrong(`${n}번은 늘 같게 정할 것이 없어요`);
  const press = text || (s.each ? s.was : s.press);
  if (!press || press === EACH) throw new TeachWrong(`${n}번에서 늘 고를 것이 필요해요`);
  const all = s.of && !s.of.includes('…') ? s.of : null;
  if (all && !all.includes(press))
    throw new TeachWrong(`${n}번 목록에 없어요: "${press}". 있는 것은 ${all.join(' · ')}`);
  const { each: _each, was: _was, ...rest } = s;
  return { ...rest, press: press.slice(0, TEXT_MAX) };
}

function named(s: RoutineStep, n: number, text: string): RoutineStep {
  if (!text || text.length > NAME_MAX)
    throw new TeachWrong(`${n}번의 이름이 필요해요 (${NAME_MAX}자까지)`);
  if ('type' in s) return { ...s, type: text };
  if ('press' in s) return s.from ? { ...s, from: text } : { ...s, press: text };
  if ('double' in s) return { double: text };
  if ('right' in s) return { right: text };
  if ('file' in s) return { file: text };
  throw new TeachWrong(`${n}번은 이름이 없는 동작이에요`);
}
