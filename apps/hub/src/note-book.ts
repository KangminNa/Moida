import type { BookFile } from './book-file';
import type { RoutineBook } from './routine-book';

/** 사용법이 붙는 자리. app과 site 가운데 하나는 빈 글자 */
export interface NotePlace {
  readonly app: string;
  readonly site: string;
}

/** 사용법 하나 (서버의 down 메시지 notes) */
export interface AppNote extends NotePlace {
  readonly revision: number;
  readonly lines: readonly string[];
}

/** 기능 카드 하나 (서버의 down 메시지 features, V5c) */
export interface AppFeature extends NotePlace {
  readonly name: string;
  readonly revision: number;
  readonly when: string;
  readonly steps: readonly string[];
  readonly done: string;
}

// 이 컴퓨터가 든 앱별 사용법 (V3b, docs/허브.md 5r장)과 기능 카드 (V5c, 5z-2장).
// 자취(trail)는 보낼 길(send)에 넘기고, 끊겨 있으면 그 길이 쌓아 둔다
export class NoteBook {
  /** 자취를 서버로 (HubLink가 붙인다) */
  send: (trail: Readonly<Record<string, unknown>>) => void = () => {};

  /** 그 사이트에서 일을 하나 끝냈다. 이 컴퓨터에서만 센다 (walk/visit-book.ts) */
  worked: (url: string) => void = () => {};

  constructor(
    readonly notes: BookFile<AppNote>,
    readonly features: BookFile<AppFeature>,
    /** 이 컴퓨터에서 배운 순서. 서버와 주고받지 않는다 (D1c-2) */
    readonly routines: RoutineBook,
  ) {}

  find(place: NotePlace): AppNote | null {
    return this.notes.list.find((n) => NoteBook.at(n, place)) ?? null;
  }

  /** 그 자리의 기능 카드. 서버가 많이 해낸 것부터 보낸 차례 그대로 */
  cards(place: NotePlace): readonly AppFeature[] {
    return this.features.list.filter((f) => NoteBook.at(f, place));
  }

  private static at(one: NotePlace, place: NotePlace): boolean {
    return one.app === place.app && one.site === place.site;
  }
}
