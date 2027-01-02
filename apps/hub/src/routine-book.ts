import { createHash } from 'node:crypto';
import type { BookFile } from './book-file';
import type { NotePlace } from './note-book';
import {
  type Before,
  type Eyed,
  type Fix,
  fixedPatch,
  logged,
  pressedPatch,
  undonePatch,
} from './routine-fixes';

/** 순서의 한 칸. 친 글과 줄의 글은 두지 않는다: 할 때마다 모델이 이번 일의 것으로 채운다 */
export type RoutineStep =
  /** 이름으로 누르기. row면 같은 이름이 여럿이라 줄까지 정해야 했다. from은 그것을 고른 목록의 이름 */
  | {
      readonly press: string;
      readonly row?: true;
      readonly from?: string;
      /** 사람이 보여 준 것 가운데 일마다 다른 것 (8r-2장) */
      readonly each?: true;
      /** 보여 줄 때 고른 것. 사람이 늘 같게로 되돌릴 때 쓴다 */
      readonly was?: string;
      /** 그 목록에서 고를 수 있던 것. 많으면 모양만 알게 앞의 몇 개 */
      readonly of?: readonly string[];
      /** 같은 이름이 여럿이라 종류로 가른다 (단추 · 링크) */
      readonly as?: string;
    }
  /** 글 쓰기. 값은 앞에 누른 칸의 이름 (모르면 빈 글자) */
  | {
      readonly type: string;
      /** 늘 이렇게 쓰라고 사람이 말로 정한 글 (8r-2장) */
      readonly always?: string;
    }
  | { readonly key: string; readonly why: string }
  /** 두 번 눌러 열기 · 오른쪽 클릭 · 파일 넣기 · 끌기 · 보내기: 이름으로 이어 누르지 않고 보고 따라 할 글로만 쓴다 (정답지) */
  | { readonly double: string }
  | { readonly right: string }
  | { readonly file: string }
  | { readonly drag: string; readonly to: string }
  | { readonly send: 'enter' | 'button' };

/** 막힌 곳 하나. at은 사람 이름과 글이 없는 말, why는 run-did.ts의 Why */
export interface Blocked {
  readonly at: string;
  readonly why: string;
}

/** 해낸 뒤 새로 나온 글 (docs/허브.md 8n-7장). lines는 됐다는 글, seen은 그때 함께 나온 줄들의 표시, n은 똑같이 본 수.
 *  answer는 저장에 서버가 됐다고 답한 표시들 (8n-8장). 없으면 서버에 보낸 것을 보지 못했다 */
export interface Proof {
  readonly lines: readonly string[];
  readonly seen: readonly string[];
  readonly n: number;
  readonly answer?: readonly string[];
}

/** 앱이나 사이트의 기능 하나를 해낸 순서 (D1c-2) */
export interface Routine extends NotePlace {
  readonly feature: string;
  readonly steps: readonly RoutineStep[];
  /** 끝까지 눌러 해낸 수 · 잇달아 틀린 수 */
  readonly ok: number;
  readonly miss: number;
  /** 최근에 막힌 곳. 해낸 적이 없으면 steps는 비어 있다 */
  readonly stuck?: readonly Blocked[];
  readonly proof?: Proof;
  /** 헛누른 것을 빼기 전의 차례. 뺀 것으로 한 번 해내면 지운다 */
  readonly full?: readonly RoutineStep[];
  /** 뺐다가 막혔다: 다시 빼지 않는다 */
  readonly tight?: boolean;
  /** 사람이 보여 준 차례 (8r-2장). 해내며 배운 것으로 바꾸거나 버리지 않는다 */
  readonly taught?: true;
  /** 보여 주기 시작한 화면 (물음표 뒤는 없다) */
  readonly url?: string;
  /** 고친 기록 (최근 것부터) · 고치기 바로 전 · 고치고 아직 해내지 못했다 (8r-3장) */
  readonly fixes?: readonly Fix[];
  readonly before?: Before;
  readonly fresh?: true;
  /** 한 번 본 것 · 사람이 되돌려 다시 넣지 않을 것 */
  readonly eyed?: readonly Eyed[];
  readonly undone?: readonly string[];
}

/** 이 컴퓨터에 두는 순서의 수. 넘으면 오래 쓰지 않은 것부터 버린다 */
const ROUTINES_MAX = 200;
/** 이만큼 잇달아 틀리면 버리고 다음에 해낸 것으로 다시 배운다 */
const MISS_MAX = 2;
const STUCK_MAX = 5;

// 배운 순서 (D1c-2 2026-12-24, docs/허브.md 5m장). 단추의 이름에 사람 이름이 섞일 수 있어 서버로 보내지 않고 이 컴퓨터에만 둔다
export class RoutineBook {
  /** 바뀌면 앱 화면에 알린다 */
  changed: () => void = () => {};

  constructor(
    private readonly file: BookFile<Routine>,
    private readonly now: () => number = Date.now,
  ) {}

  find(place: NotePlace, feature: string): Routine | null {
    return this.file.list.find((r) => RoutineBook.same(r, { ...place, feature })) ?? null;
  }

  /** 그 자리에서 해낸 적이 있는 것들. 최근 것부터 */
  at({ app, site }: NotePlace): readonly Routine[] {
    return this.file.list.filter((r) => r.app === app && r.site === site && r.steps.length > 0);
  }

  /** 끝까지 눌러 해냈다 */
  hit(r: Routine): void {
    const { fresh: _fresh, ...rest } = r;
    this.put(r, { ...rest, ok: r.ok + 1, miss: 0 });
  }

  /** 중간에 멈췄거나 확인에서 틀렸다. again은 그 일을 끝내 해냈을 때 실제로 한 순서 */
  miss(r: Routine, again: readonly RoutineStep[] | null): void {
    const miss = r.miss + 1;
    const back = r.fresh && miss >= MISS_MAX ? undonePatch(r, this.time, 'failed') : null;
    if (back) this.keep(r, back);
    else if (miss < MISS_MAX || r.taught) this.put(r, { ...r, miss });
    else if (again) this.put(r, { ...RoutineBook.bare(r), steps: again, ok: 0, miss: 0 });
    else {
      const left = { ...RoutineBook.bare(r), steps: [], ok: 0, miss: 0 };
      this.put(r, r.stuck?.length ? left : null);
    }
  }

  learn(place: NotePlace, feature: string, steps: readonly RoutineStep[], ok = 0): void {
    const { app, site } = place;
    const was = this.find(place, feature);
    if (was?.taught) {
      this.hit(was);
      return;
    }
    const fresh = { ...(was && RoutineBook.bare(was)), app, site, feature, steps, ok, miss: 0 };
    this.put(fresh, fresh);
  }

  /** 사람이 보여 준 차례. 같은 이름의 것이 있으면 바꾼다 */
  teach(
    { app, site }: NotePlace,
    feature: string,
    steps: readonly RoutineStep[],
    { proof, url }: { readonly proof?: Proof | null; readonly url?: string } = {},
  ): Routine {
    const bare: Routine = { app, site, feature, steps, ok: 0, miss: 0, taught: true };
    const made = { ...bare, ...(proof ? { proof } : {}), ...(url ? { url } : {}) };
    const fix = { at: this.time, how: 'shown', what: '직접 보여 주셨어요' } as const;
    const was = this.find({ app, site }, feature);
    const now = { ...made, fixes: logged(was ?? {}, fix) };
    this.put(now, now);
    return now;
  }

  /** 차례를 고친다. 바로 전의 것을 두고 까닭을 적는다 (8r-3장) */
  fixed(
    r: Routine,
    steps: readonly RoutineStep[],
    fix: Omit<Fix, 'at'>,
    more: Parameters<typeof fixedPatch>[3] = {},
  ): Routine {
    return this.keep(r, fixedPatch(r, steps, { ...fix, at: this.time }, more));
  }

  /** 앱에서 사람이 눌러 고쳤다. null은 뺀 것 */
  pressed(r: Routine, steps: readonly (RoutineStep | null)[], what: string): Routine {
    return this.keep(r, pressedPatch(r, steps, { at: this.time, how: 'pressed', what }));
  }

  /** 고치기 바로 전으로. 돌아갈 것이 없으면 null */
  undo(id: string): Routine | null {
    const r = this.file.list.find((one) => RoutineBook.id(one) === id);
    const back = r && undonePatch(r, this.time, 'undone');
    return r && back ? this.keep(r, back) : null;
  }

  private get time(): string {
    return new Date(this.now()).toISOString();
  }

  /** 막힌 곳을 더하고, 이번에 지나간 곳은 뺀다 */
  stuck(
    place: NotePlace,
    feature: string,
    more: readonly Blocked[],
    passed: ReadonlySet<string>,
  ): void {
    const { app, site } = place;
    const was = this.find(place, feature);
    const old = (was?.stuck ?? []).filter(
      (b) => !passed.has(b.at) && !more.some((m) => m.at === b.at),
    );
    const stuck = [...more, ...old].slice(0, STUCK_MAX);
    if (stuck.length === 0 && !was?.stuck?.length) return;
    const now = { steps: [], ok: 0, miss: 0, ...was, app, site, feature, stuck };
    this.put(now, stuck.length > 0 || now.steps.length > 0 ? now : null);
  }

  /** 순서에 붙은 것을 고친다. undefined는 지운다 */
  keep(r: Routine, more: { [K in keyof Routine]?: Routine[K] | undefined }): Routine {
    const now = JSON.parse(JSON.stringify({ ...r, ...more })) as Routine;
    this.put(r, now);
    return now;
  }

  /** 차례가 바뀌면 그 차례로 본 결과 글과 빼기 전의 차례는 맞지 않는다 */
  private static bare({ proof: _proof, full: _full, ...rest }: Routine): Routine {
    return rest;
  }

  /** 앱 화면에서 사람이 지운다 */
  forget(id: string): void {
    const r = this.file.list.find((one) => RoutineBook.id(one) === id);
    if (r) this.put(r, null);
  }

  get list(): readonly Routine[] {
    return this.file.list;
  }

  static id(r: Pick<Routine, 'app' | 'site' | 'feature'>): string {
    const key = JSON.stringify([r.app, r.site, r.feature]);
    return createHash('sha256').update(key).digest('hex').slice(0, 16);
  }

  private put(was: Pick<Routine, 'app' | 'site' | 'feature'>, now: Routine | null): void {
    const rest = this.file.list.filter((r) => !RoutineBook.same(r, was));
    this.file.put('local', [...(now ? [now] : []), ...rest].slice(0, ROUTINES_MAX));
    this.changed();
  }

  private static same(
    a: Pick<Routine, 'app' | 'site' | 'feature'>,
    b: Pick<Routine, 'app' | 'site' | 'feature'>,
  ): boolean {
    return a.app === b.app && a.site === b.site && a.feature === b.feature;
  }
}
