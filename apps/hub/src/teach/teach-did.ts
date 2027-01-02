import type { IconMark } from '../label-book';
import type { RoutineStep } from '../routine-book';

// 보여 준 것 하나와, 그것을 배운 차례의 칸으로 (docs/허브.md 8r-2장)

/** 일마다 다른 것을 누른 자리와, 이름을 못 읽은 자리에 대신 적는 말 */
export const EACH = '[이번에 고를 것]';
export const UNREAD = '[이름을 못 읽은 곳]';

export interface Did {
  readonly kind: 'press' | 'chose' | 'wrote' | 'key' | 'double' | 'right' | 'file';
  name: string;
  /** 고른 목록의 이름 · 키를 친 까닭 */
  readonly from: string;
  readonly each: boolean;
  /** 같은 이름이 여럿이라 줄을 정해야 한다 */
  readonly row: boolean;
  /** 이름이 같은 것 가운데 이 종류는 하나다 */
  readonly as: string;
  readonly id: number;
  /** 글이 없는 아이콘의 모양: 이름을 나중에 안다 */
  readonly mark: IconMark | null;
  /** 두 번 누르기의 앞 누르기 */
  gone: boolean;
  /** 누를 것으로 보이지 않았다: 누르고 나온 것이 있을 때만 남긴다 */
  readonly blank: boolean;
  /** 그 목록에 있던 것 */
  readonly of: readonly string[];
  /** 꼭 채워야 하는 칸 */
  readonly must: boolean;
  /** 몇 번째로 한 것인가 */
  readonly at: number;
}

/** 같은 칸에 다시 쓰거나 고른 것은 처음 자리에 마지막 것으로 */
export function tidy(list: readonly Did[]): Did[] {
  const out: Did[] = [];
  for (const d of list) {
    const same = ['wrote', 'chose', 'file'].includes(d.kind) && d.id >= 0;
    const at = same ? out.findIndex((o) => o.kind === d.kind && o.id === d.id) : -1;
    if (at >= 0) out[at] = d;
    else out.push(d);
  }
  return out;
}

/** 배운 차례의 한 칸 */
export function stepOf(d: Did): RoutineStep {
  const name = d.name || UNREAD;
  const on = d.each ? EACH : name;
  switch (d.kind) {
    case 'wrote':
      return { type: name };
    case 'chose':
      return {
        ...{ press: d.name || EACH, from: d.from || UNREAD },
        ...(d.each ? { each: true } : {}),
        ...(d.of.length > 1 ? { of: d.of } : {}),
      };
    case 'key':
      return { key: d.name, why: d.from };
    case 'double':
      return { double: on };
    case 'right':
      return { right: on };
    case 'file':
      return { file: name };
    default:
      return {
        press: on,
        ...(d.as ? { as: d.as } : d.row ? { row: true } : {}),
        ...(d.each ? { each: true } : {}),
      };
  }
}
