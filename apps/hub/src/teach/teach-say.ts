import type { RoutineStep } from '../routine-book';
import type { TeachChange } from './teach-fix';
import { fieldOf, nameOf } from './teach-join';

// 정답지를 어떻게 고쳤는지 사람에게 하는 말 (docs/허브.md 8r-3장)

/** 꼭 채우라는 표시는 이름이 아니다 */
const plain = (on: string): string => on.replace(/\s*\*+$/, '');

function one(s: RoutineStep): string {
  const on = plain(nameOf(s));
  if ('type' in s) return `${on} 쓰기`;
  if ('press' in s && s.from) return s.each ? `${on} 고르기` : `${on}에서 ${s.press} 고르기`;
  if ('press' in s && s.each) return '할 일에 맞는 것 누르기';
  if ('key' in s) return 'Enter 누르기';
  return `"${on}" 누르기`;
}

export function fixedSay(added: readonly RoutineStep[], gone: readonly RoutineStep[]): string {
  const more = added.map(one).join(', ');
  const less = gone.map((s) => `"${nameOf(s)}"`).join(', ');
  const [only] = added;
  if (!more) return `이제 없는 ${less} 동작을 뺐어요`;
  if (less) return `${less} 대신 ${more}로 바꿨어요`;
  const field = added.length === 1 && only ? fieldOf(only) : null;
  return field ? `${plain(field)} 칸이 새로 생겨서 ${more}를 더했어요` : `${more}를 더했어요`;
}

/** 말하거나 눌러서 고친 것 */
export function changeSay(steps: readonly RoutineStep[], changes: readonly TeachChange[]): string {
  const sayOne = ({ n, to, text }: TeachChange) => {
    const s = steps[n - 1];
    const on = s ? plain(nameOf(s)) : `${n}번`;
    if (to === 'drop') return `"${on}" 빼기`;
    if (to === 'each') return `${on}: 할 때마다 정함`;
    if (to === 'name') return `${n}번 이름: ${text ?? ''}`;
    return text ? `${on}: 늘 ${text.trim().slice(0, 40)}` : `${on}: 늘 같게`;
  };
  return changes.map(sayOne).join(', ');
}

/** 늘 고르던 것을 두 번 바꿨다 */
export const valueSay = (on: string): string =>
  `${plain(on)}: 두 번 고치셔서 할 때마다 정하게 바꿨어요`;
