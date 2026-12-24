import type { BookFile } from './book-file';
import type { NotePlace } from './note-book';

/** 순서의 한 칸. 친 글과 줄의 글은 두지 않는다: 할 때마다 모델이 이번 일의 것으로 채운다 */
export type RoutineStep =
  /** 이름으로 누르기. row면 같은 이름이 여럿이라 줄까지 정해야 했다 */
  | { readonly press: string; readonly row?: true }
  /** 글 쓰기. 값은 앞에 누른 칸의 이름 (모르면 빈 글자) */
  | { readonly type: string }
  | { readonly key: string; readonly why: string };

/** 앱이나 사이트의 기능 하나를 해낸 순서 (D1c-2) */
export interface Routine extends NotePlace {
  readonly feature: string;
  readonly steps: readonly RoutineStep[];
  /** 끝까지 눌러 해낸 수 · 잇달아 틀린 수 */
  readonly ok: number;
  readonly miss: number;
}

/** 이 컴퓨터에 두는 순서의 수. 넘으면 오래 쓰지 않은 것부터 버린다 */
const ROUTINES_MAX = 200;
/** 이만큼 잇달아 틀리면 버리고 다음에 해낸 것으로 다시 배운다 */
const MISS_MAX = 2;

// 배운 순서 (D1c-2 2026-12-24, docs/허브.md 5m장). 단추의 이름에 사람 이름이 섞일 수 있어 서버로 보내지 않고 이 컴퓨터에만 둔다
export class RoutineBook {
  constructor(private readonly file: BookFile<Routine>) {}

  find(place: NotePlace, feature: string): Routine | null {
    return this.file.list.find((r) => RoutineBook.same(r, { ...place, feature })) ?? null;
  }

  /** 끝까지 눌러 해냈다 */
  hit(r: Routine): void {
    this.put(r, { ...r, ok: r.ok + 1, miss: 0 });
  }

  /** 중간에 멈췄거나 확인에서 틀렸다. again은 그 일을 끝내 해냈을 때 실제로 한 순서 */
  miss(r: Routine, again: readonly RoutineStep[] | null): void {
    const miss = r.miss + 1;
    if (miss < MISS_MAX) this.put(r, { ...r, miss });
    else this.put(r, again && { ...r, steps: again, ok: 0, miss: 0 });
  }

  learn(place: NotePlace, feature: string, steps: readonly RoutineStep[]): void {
    const { app, site } = place;
    const fresh = { app, site, feature, steps, ok: 0, miss: 0 };
    this.put(fresh, fresh);
  }

  private put(was: Pick<Routine, 'app' | 'site' | 'feature'>, now: Routine | null): void {
    const rest = this.file.list.filter((r) => !RoutineBook.same(r, was));
    this.file.put('local', [...(now ? [now] : []), ...rest].slice(0, ROUTINES_MAX));
  }

  private static same(
    a: Pick<Routine, 'app' | 'site' | 'feature'>,
    b: Pick<Routine, 'app' | 'site' | 'feature'>,
  ): boolean {
    return a.app === b.app && a.site === b.site && a.feature === b.feature;
  }
}
