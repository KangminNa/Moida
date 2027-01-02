import type { Routine, RoutineStep } from '../routine-book';
import type { Eyed } from '../routine-fixes';
import { EACH, UNREAD } from './teach-did';

// 사람이 이어서 한 것을 정답지에 끼우기 (docs/허브.md 8r-3장). 정답지의 차례와 맞춰 보고 없던 것만 그 자리에 넣는다.
// 꼭 필요했던 것만 넣는다: 꼭 채울 칸이거나, 화면 · Moda가 이름을 대며 달라고 했거나, 끝까지 가는 길에 있던 누르기.
// 나머지는 한 번 본 것으로 두고 한 번 더 보면 넣는다. 확실하지 않은 누르기는 버린다

/** 사람이 한 것 하나 */
export interface Heard {
  readonly step: RoutineStep;
  /** 꼭 채워야 하는 칸이거나 화면이 이름을 대며 달라고 했다 */
  readonly must: boolean;
  /** 이것을 나오게 한 앞의 누르기. 처음부터 있었으면 null */
  readonly from: number | null;
  /** 그때 보이던 칸들의 이름 */
  readonly fields: ReadonlySet<string>;
}

/** Moda가 멈춘 데 */
export interface LeftOff {
  /** Moda가 한 것 */
  readonly did: readonly RoutineStep[];
  /** 누르려는데 없던 이름 */
  readonly lost: ReadonlySet<string>;
  /** 멈춘 까닭 */
  readonly why: string;
  /** 멈췄을 때 보이던 칸들의 이름 */
  readonly first: ReadonlySet<string>;
}

export interface Joined {
  readonly steps: readonly RoutineStep[];
  readonly added: readonly RoutineStep[];
  /** 더는 없는 것 */
  readonly gone: readonly RoutineStep[];
  readonly eyed: readonly Omit<Eyed, 'at'>[];
}

/** 칸의 이름. 누르기면 null */
export const fieldOf = (s: RoutineStep): string | null =>
  'type' in s ? s.type : 'press' in s && s.from ? s.from : null;

/** 화면의 이름. 다시 넣지 않을 것을 가릴 때도 쓴다 */
export function nameOf(s: RoutineStep): string {
  const field = fieldOf(s);
  if (field !== null) return field;
  return Object.values(s).find((v): v is string => typeof v === 'string') ?? '';
}

/** 같은 동작인가. 정답지의 "할 때마다 정함"은 무엇을 눌렀든 같다 */
function same(saved: RoutineStep, one: RoutineStep, loose: boolean): boolean {
  const [a, b] = [fieldOf(saved), fieldOf(one)];
  if (a !== null || b !== null) return a === b;
  if ('press' in saved && 'press' in one) {
    if (saved.each) return loose || !!one.each || !!one.row;
    return saved.press.replace(/\d+/g, '#') === one.press.replace(/\d+/g, '#');
  }
  const kind = (s: RoutineStep) => Object.keys(s)[0];
  return kind(saved) === kind(one) && nameOf(saved) === nameOf(one);
}

/** 가장 길게 맞는 짝들 [정답지의 자리, 한 것의 자리] */
export function pairs(
  saved: readonly RoutineStep[],
  did: readonly RoutineStep[],
  loose: boolean,
): [number, number][] {
  const best = saved.map(() => did.map(() => 0));
  const at = (i: number, j: number) => best[i]?.[j] ?? 0;
  const fits = (i: number, j: number) => {
    const [a, b] = [saved[i], did[j]];
    return !!a && !!b && same(a, b, loose);
  };
  for (let i = saved.length - 1; i >= 0; i--)
    for (let j = did.length - 1; j >= 0; j--) {
      const row = best[i];
      const skip = Math.max(at(i + 1, j), at(i, j + 1));
      if (row) row[j] = fits(i, j) ? Math.max(skip, 1 + at(i + 1, j + 1)) : skip;
    }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < saved.length && j < did.length; ) {
    if (fits(i, j) && at(i, j) === 1 + at(i + 1, j + 1)) out.push([i++, j++]);
    else if (at(i + 1, j) >= at(i, j + 1)) i += 1;
    else j += 1;
  }
  return out;
}

/** 이름을 모르고 멈춘 일이 무슨 일이었나: 한 것이 그 차례의 앞과 맞는 하나 */
export function nearest(list: readonly Routine[], did: readonly RoutineStep[]): Routine | null {
  const scored = list
    .map((r) => ({ r, n: pairs(r.steps, did, true).length }))
    .filter(({ n }) => n >= 2 && n >= did.length * 0.6)
    .sort((a, b) => b.n - a.n);
  const [one, two] = scored;
  return one && one.n !== two?.n ? one.r : null;
}

/** 정답지의 칸을 채우러 들어가는 누르기를 다시 했다: 고친 것이 아니라 새로 하나 더 만든 것이다 */
export function another(saved: readonly RoutineStep[], heard: readonly RoutineStep[]): boolean {
  const field = saved.findIndex((s) => fieldOf(s) !== null);
  const open = saved[field - 1];
  return !!open && heard.some((h) => same(open, h, false));
}

/** 그 일을 이어서 한 것인가. 막힌 것을 두고 다른 일을 했을 수 있다 */
function belongs(
  saved: readonly RoutineStep[],
  { did, first }: LeftOff,
  heard: readonly Heard[],
  mine: ReadonlySet<string>,
): boolean {
  const all = [...new Set(saved.flatMap((s) => fieldOf(s) ?? []))];
  if (all.length === 0) return true;
  const put = new Set(did.flatMap((d) => fieldOf(d) ?? []));
  const most = (some: readonly string[], ok: (f: string) => boolean) =>
    some.length > 0 && some.filter(ok).length * 2 >= some.length;
  const last = heard.at(-1)?.fields ?? new Set();
  // 채우던 양식이 끝까지 그대로 있었거나, 남은 칸을 사람이 채웠다
  return (
    most(
      all.filter((f) => put.has(f) && first.has(f)),
      (f) => last.has(f) || mine.has(f),
    ) ||
    most(
      all.filter((f) => !put.has(f)),
      (f) => mine.has(f),
    )
  );
}

/** 늘 고르던 것을 사람이 바꾼 칸들. wrote는 이 글을 그대로 썼는가 */
export function changedIn(
  saved: readonly RoutineStep[],
  did: readonly RoutineStep[],
  heard: readonly RoutineStep[],
  wrote: (text: string) => boolean,
): readonly Omit<Eyed, 'at'>[] {
  return saved.flatMap((s) => {
    const on = fieldOf(s);
    const now = on ? heard.findLast((h) => fieldOf(h) === on) : null;
    if (!on || !now) return [];
    if ('type' in s)
      return s.always && 'type' in now && !wrote(s.always) ? [value(on, s.always)] : [];
    if (!('press' in s) || s.each || !('press' in now) || now.press === s.press) return [];
    // 이번 할 일의 말대로 다르게 고른 것을 고쳤다: 정답지의 것이 틀린 것이 아니다
    const mine = did.findLast((d) => fieldOf(d) === on);
    if (mine && 'press' in mine && mine.press !== s.press) return [];
    // 다른 양식에 있는 같은 이름의 칸
    if (s.of && now.of && s.of.join('\n') !== now.of.join('\n')) return [];
    return [value(on, s.press, now.each || now.press === EACH ? undefined : now.press)];
  });
}

const value = (on: string, was: string, now?: string) => ({
  ...{ kind: 'value' as const, on, was },
  ...(now ? { now } : {}),
});

/** 사람이 이어서 끝낸 것을 끼운다. seen은 전에 한 번 본 칸. 그 일을 이어서 한 것이 아니면 null */
export function joinSteps(
  routine: Pick<Routine, 'steps' | 'undone'>,
  left: LeftOff,
  heard: readonly Heard[],
  seen: ReadonlySet<string>,
): Joined | null {
  const { did, lost, why } = left;
  const saved = routine.steps;
  const reached = new Set(pairs(saved, did, true).map(([i]) => i));
  const stopped = Math.max(-1, ...reached) + 1;
  const matched = new Map(
    pairs(
      saved,
      heard.map((h) => h.step),
      false,
    ).map(([i, j]) => [j, i]),
  );
  const last = heard.length - 1;
  const ended = matched.has(last);
  const put = new Set(
    [...matched.keys()].flatMap((j) => fieldOf(heard[j]?.step ?? { key: '', why: '' }) ?? []),
  );
  if (!belongs(saved, left, heard, put)) return null;
  const named = ({ step, must }: Heard) => {
    const name = nameOf(step);
    return must || (name.length > 1 && why.includes(name));
  };
  // 뒤에서부터: 뒤의 필요한 것을 나오게 한 누르기는 필요하다
  const need = new Set<number>(matched.keys());
  const eyed: Omit<Eyed, 'at'>[] = [];
  const no = new Set(routine.undone);
  const all = new Set(saved.flatMap((s) => fieldOf(s) ?? []));
  for (let j = last; j >= 0; j--) {
    const h = heard[j];
    if (!h || matched.has(j)) continue;
    const name = nameOf(h.step);
    const field = fieldOf(h.step);
    if (no.has(name) || (field !== null && all.has(field))) continue;
    if (field !== null) {
      if (named(h) || seen.has(field)) need.add(j);
      else if (field && field !== UNREAD) eyed.push({ kind: 'field', on: field });
      continue;
    }
    const leads = heard.some((x, k) => k > j && x.from === j && need.has(k));
    const picks = h.from !== null && !matched.has(h.from) && named(heard[h.from] ?? h);
    if (leads || named(h) || picks || (j === last && !ended)) need.add(j);
  }
  // 정답지의 i번째 앞에 넣을 것
  const slots = new Map<number, RoutineStep[]>();
  const added: RoutineStep[] = [];
  for (const j of [...need].sort((a, b) => a - b)) {
    const h = heard[j];
    if (!h || matched.has(j)) continue;
    const before = [...matched].filter(([k]) => k < j).map(([, i]) => i);
    const after = [...matched].filter(([k]) => k > j).map(([, i]) => i);
    const low = Math.max(-1, ...before) + 1;
    const opened = h.from !== null ? matched.get(h.from) : undefined;
    const slot =
      opened === undefined
        ? Math.max(low, Math.min(stopped, saved.length, ...after))
        : Math.max(low, opened + 1);
    // 이미 지나온 길에서 다른 것을 눌렀다: 처음부터 다른 일을 한 것이다
    if (fieldOf(h.step) === null && slot < stopped - 1 && opened !== saved.length - 1) return null;
    slots.set(slot, [...(slots.get(slot) ?? []), h.step]);
    added.push(h.step);
  }
  const mine = new Set(matched.values());
  const gone = saved.filter((s, i) => {
    if (reached.has(i) || mine.has(i)) return false;
    if (lost.has(nameOf(s))) return true;
    // 마지막 누르기를 다른 이름으로 눌러 끝냈다
    return !ended && i === saved.length - 1 && 'press' in s && !s.from && need.has(last);
  });
  const steps = [...saved.keys(), saved.length].flatMap((i) => {
    const s = saved[i];
    return [...(slots.get(i) ?? []), ...(s && !gone.includes(s) ? [s] : [])];
  });
  return { steps, added, gone, eyed: eyed.reverse() };
}
