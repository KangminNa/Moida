import { type Routine, RoutineBook, type RoutineStep } from '../routine-book';
import { EACH, UNREAD } from './teach-steps';

// 보여 준 차례를 사람이 읽는 줄로 (docs/허브.md 8r-2장). 앱의 자동화 화면 · O.D · Moda의 pc_learn이 같은 줄을 본다

export interface TeachLine {
  readonly n: number;
  /** 화면에 있던 이름 */
  readonly on: string;
  readonly what: string;
  /** 늘 같게 · 할 때마다 정함. 정할 것이 없는 동작이면 null */
  readonly pick: 'same' | 'each' | null;
  /** 눌러서 바꿀 수 있는 쪽. 늘 쓸 글처럼 말로 알려 줘야 하면 null */
  readonly flip: 'same' | 'each' | null;
  readonly unread: boolean;
}

export interface TaughtItem {
  readonly id: string;
  readonly site: string;
  readonly name: string;
  /** 처음 화면 */
  readonly url: string;
  readonly lines: readonly TeachLine[];
  /** 저장한 뒤 나온 글 */
  readonly proof: string;
  readonly ok: number;
}

export interface TeachView {
  /** 보여 주는 중 */
  readonly now: {
    /** wait: Moda의 화면 일이 끝나기를 기다린다 · find: 보여 줄 Chrome 창을 기다린다 · watch: 보고 있다 */
    readonly state: 'wait' | 'find' | 'watch';
    readonly name: string;
    readonly site: string;
    readonly lines: readonly string[];
    readonly hint: string;
  } | null;
  readonly items: readonly TaughtItem[];
  /** 방금 보여 준 것. 사진은 이 앱의 메모리에만 있다 */
  readonly shown: {
    readonly id: string;
    readonly photo: string | null;
    readonly ms: number;
    readonly notes: readonly string[];
    readonly chatId: string | null;
  } | null;
  readonly error: string | null;
}

const KEYS: Readonly<Record<string, string>> = { enter: 'Enter' };
const ICON = '이름을 못 읽은 곳';
const FIELD = '이름을 못 읽은 칸';

function plain(
  on: string,
  what: string,
  pick: TeachLine['pick'] = null,
  flip: TeachLine['flip'] = null,
) {
  const unread = on === UNREAD;
  return { on: unread ? (pick ? FIELD : ICON) : on, what, pick, flip, unread };
}

function lineOf(s: RoutineStep): Omit<TeachLine, 'n'> {
  if ('press' in s) {
    if (s.from && s.each) return plain(s.from, '고르기', 'each', s.was ? 'same' : null);
    if (s.from) return plain(s.from, `${s.press} 고르기`, 'same', 'each');
    if (s.each) return plain('할 일에 맞는 것', '누르기', 'each', s.was ? 'same' : null);
    return plain(s.press, '누르기');
  }
  if ('type' in s) {
    if (s.always) return plain(s.type || UNREAD, `"${s.always}" 쓰기`, 'same', 'each');
    return plain(s.type || UNREAD, '쓰기', 'each');
  }
  if ('double' in s) return plain(s.double === EACH ? '할 일에 맞는 것' : s.double, '두 번 누르기');
  if ('right' in s)
    return plain(s.right === EACH ? '할 일에 맞는 것' : s.right, '오른쪽 단추로 누르기');
  if ('file' in s) return plain(s.file, '파일 넣기', 'each');
  if ('key' in s) return plain(KEYS[s.key] ?? s.key, '키 누르기');
  return plain('', '');
}

export function teachLines(steps: readonly RoutineStep[]): TeachLine[] {
  return steps.map((s, i) => ({ n: i + 1, ...lineOf(s) }));
}

/** 보는 동안의 한 줄 */
export function seenLine(s: RoutineStep): string {
  const { on, what } = lineOf(s);
  if ('type' in s) return `${on} 쓰기 (쓴 글은 저장 안 함)`;
  return 'press' in s && s.from ? `${on}에서 ${what}` : `${on} ${what}`;
}

export function taughtItem(r: Routine): TaughtItem {
  return {
    ...{ id: RoutineBook.id(r), site: r.site, name: r.feature, url: r.url ?? '', ok: r.ok },
    lines: teachLines(r.steps),
    proof: r.proof?.lines[0] ?? '',
  };
}

/** 이름 없이 시작했을 때: 양식을 연 것과 마지막에 누른 것 */
export function guessName(steps: readonly RoutineStep[]): string {
  const plainly = (s: RoutineStep) =>
    'press' in s && !s.from && !s.each && s.press !== UNREAD ? s.press : '';
  const field = steps.findIndex((s) => 'type' in s || ('press' in s && !!s.from));
  const opened = (field < 0 ? [] : steps.slice(0, field)).map(plainly).filter(Boolean).at(-1);
  const last = steps.map(plainly).filter(Boolean).at(-1);
  return [...new Set([opened, last])].filter(Boolean).join(' · ').slice(0, 60) || '보여 준 일';
}

/** 다시 할 때 열 처음 화면. 물음표 뒤의 값은 남기지 않는다 */
export function startUrl(raw: string): string {
  const url = URL.parse(raw);
  if (!url || !/^https?:$/.test(url.protocol)) return '';
  const route = /^#!?\/[^?]*/.exec(url.hash)?.[0] ?? '';
  return `${url.origin}${url.pathname}${route}`.slice(0, 500);
}
