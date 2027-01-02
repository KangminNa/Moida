import { type IconLabel, type IconMark, LabelBook } from '../label-book';
import type { MapBook } from '../map-book';
import type { PageMind } from '../page/icon-guess';
import type { PageWire } from '../page/page-wire';
import { type Routine, RoutineBook, type RoutineStep } from '../routine-book';
import type { AfterView } from './teach-after';
import { fixSteps, type TeachChange, TeachWrong } from './teach-fix';
import type { Front, FrontNow } from './teach-front';
import { changeSay } from './teach-say';
import {
  guessName,
  seenLine,
  startUrl,
  type TaughtItem,
  type TeachView,
  taughtItem,
} from './teach-view';
import { type Taught, TeachWatch } from './teach-watch';

// 한 번 보여 주면 배운다 (docs/허브.md 8r-2장): 사람이 시작하고, 첫 동작을 하기 전까지는 앞에 있는 Chrome 창을 따라가고,
// 첫 동작 뒤에는 그 탭만 본다. 다 했다고 하면 차례를 이 컴퓨터에만 저장한다. 한 번에 하나만

export interface TeachBooks {
  readonly routines: RoutineBook;
  readonly labels: LabelBook;
  readonly maps: MapBook;
}

export interface TeachNeeds {
  /** 직접 연결. 꺼져 있으면 켜고 붙는다. 못 붙으면 null */
  readonly wire: () => Promise<PageWire | null>;
  readonly alive: () => boolean;
  /** 연결을 쓰는 중이라고 알린다 */
  readonly used: () => void;
  /** 보면 안 되는 주소(Moida의 화면)면 던진다 */
  readonly check: (url: string) => void;
  readonly labels: (url: string) => readonly IconLabel[];
  readonly eyes: PageMind | null;
  readonly front: () => Promise<FrontNow>;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

type End = 'done' | 'quit' | 'away' | 'lost' | 'late' | 'idle';

interface Now {
  state: 'wait' | 'find' | 'watch';
  readonly name: string;
  readonly chatId: string | null;
  hint: string;
  /** 보고 있는 창과 주소 */
  at: Front | null;
  watch: TeachWatch | null;
  since: number;
  over: 'done' | 'quit' | null;
}

/** 앞 창과 탭을 보는 사이 · 아무것도 안 하면 그만두는 시간 · 가장 길게 (ms) */
const LOOK_MS = 300;
const IDLE_MS = 5 * 60_000;
const LONG_MS = 20 * 60_000;
const NAME_MAX = 60;

const OPEN = 'Chrome에서 보여 줄 화면을 열어 주세요';
const HINT = {
  private: '시크릿 창은 보지 않아요. 평소 창에서 보여 주세요',
  own: 'Moida 화면은 보지 않아요. 보여 줄 사이트를 열어 주세요',
};
const NOTE: Readonly<Partial<Record<End, string>>> = {
  lost: '보던 탭이 닫혀서 거기까지 봤어요',
  late: '20분이 지나서 거기까지 봤어요',
};

export class HubTeach {
  changed: (view: TeachView) => void = () => {};
  /** 다 봤다: 앱 창에 차례를 보인다 */
  ready: () => void = () => {};
  /** 보기 시작한다: 이어서 하는 것 보기(teach-after.ts)와 함께 보지 않는다 */
  starts: () => void = () => {};
  /** 그동안 Moda가 화면을 쓰지 않게 */
  alone: <T>(run: () => Promise<T>) => Promise<T> = (run) => run();
  private books: TeachBooks | null = null;
  private now: Now | null = null;
  private shown: TeachView['shown'] = null;
  private unread: { readonly id: string; list: Taught['unread'] } | null = null;
  private error: string | null = null;
  private after: AfterView = { now: null, learned: null, note: null };

  constructor(private readonly needs: TeachNeeds) {}

  /** 서버에 붙을 때마다 그 서버의 책으로 */
  use(books: TeachBooks): void {
    this.stop();
    this.books = books;
    this.shown = null;
    this.error = null;
    this.show();
  }

  /** 보여 준 일들 (최근 것부터) */
  get items(): readonly TaughtItem[] {
    return this.list.map(taughtItem);
  }

  private get list(): readonly Routine[] {
    return (this.books?.routines.list ?? []).filter((r) => r.taught);
  }

  /** 보기 시작한다. 이미 보는 중이면 false */
  start(name: string, chatId: string | null = null): boolean {
    if (this.now || !this.books) return false;
    const now: Now = {
      ...{ state: 'wait', name: name.trim().slice(0, NAME_MAX), chatId, hint: '' },
      ...{ at: null, watch: null, since: this.needs.now(), over: null },
    };
    this.now = now;
    this.error = null;
    this.show();
    void this.alone(() => this.run(now, this.books as TeachBooks))
      .catch((error: Error) => {
        console.warn(`허브: 보여 주는 일을 보지 못했어요 (${error.message})`);
        this.error = '보는 중에 오류가 나서 그만뒀어요. 다시 보여 주세요';
      })
      .finally(() => {
        void now.watch?.close().catch(() => null);
        this.now = null;
        this.show();
      });
    return true;
  }

  /** 다 했어요 */
  done(): void {
    if (this.now) this.now.over ??= 'done';
  }

  /** 그만두기: 본 것을 버린다 */
  stop(): void {
    if (this.now) this.now.over = 'quit';
  }

  /** 이어서 하시는 것을 보는 중 · 방금 배운 것 (8r-3장) */
  beside(after: AfterView): void {
    this.after = after;
    this.show();
  }

  /** 고치기 바로 전으로 */
  undo(id: string): void {
    this.books?.routines.undo(id);
    if (this.unread?.id === id) this.unread = null;
    this.show();
  }

  /** 앱에서 본 그 카드를 닫는다 */
  drop(id: string): void {
    this.books?.routines.forget(id);
    if (this.shown?.id === id) this.shown = null;
    this.show();
  }

  /** 고친다. 고칠 수 없으면 TeachWrong */
  fix(
    id: string,
    changes: readonly TeachChange[],
    { rename = '', pressed = false }: { readonly rename?: string; readonly pressed?: boolean } = {},
  ): TaughtItem {
    const { books } = this;
    const was = this.list.find((r) => RoutineBook.id(r) === id);
    if (!books || !was) throw new TeachWrong('그 일은 이 컴퓨터에 없어요');
    const all = fixSteps(was.steps, changes);
    const steps = all.filter((s) => s !== null);
    const feature = rename.trim().slice(0, NAME_MAX) || was.feature;
    const other = this.list.find((r) => r.site === was.site && r.feature === feature);
    if (other && other !== was) throw new TeachWrong(`이름이 같은 일이 이미 있어요: "${feature}"`);
    this.learn(books, was, changes, all);
    // 차례가 바뀌면 끝난 모습도 다를 수 있다
    const same = steps.length === was.steps.length;
    const old = books.routines.find(was, feature);
    if (old && old !== was) books.routines.forget(RoutineBook.id(old));
    const what = changeSay(was.steps, changes);
    let now = was;
    if (pressed) now = books.routines.pressed(was, all, what);
    else if (what) now = books.routines.fixed(was, steps, { how: 'said', what });
    // 말씀해 주셨으니 거절한 까닭을 더 기다리지 않는다
    const eyed = pressed ? now.eyed : now.eyed?.filter((e) => e.kind !== 'refused');
    now = books.routines.keep(now, { feature, eyed, ...(same ? {} : { proof: undefined }) });
    const next = taughtItem(now);
    if (this.shown?.id === id) this.shown = { ...this.shown, id: next.id };
    if (this.unread?.id === id) this.unread = { id: next.id, list: this.unread.list };
    this.show();
    return next;
  }

  /** 이름을 알려 준 아이콘은 다음에도 그 이름으로 찾는다 */
  private learn(
    books: TeachBooks,
    { site }: Routine,
    changes: readonly TeachChange[],
    all: readonly (RoutineStep | null)[],
  ): void {
    const { unread } = this;
    if (!unread || unread.id !== this.shown?.id) return;
    const found = (n: number): IconMark | undefined => unread.list.find((u) => u.n === n)?.mark;
    for (const { n, to, text } of changes) {
      const mark = to === 'name' ? found(n) : undefined;
      const at = new Date(this.needs.now()).toISOString();
      if (mark && text)
        books.labels.learn({ site, name: text.trim(), mark, photo: '', at, chatId: null });
    }
    // 뺀 만큼 번호가 당겨진다
    const kept = all.flatMap((s, i) => (s ? [i + 1] : []));
    unread.list = unread.list.flatMap(({ n, mark }) => {
      const at = kept.indexOf(n);
      return at < 0 ? [] : [{ n: at + 1, mark }];
    });
  }

  private async run(now: Now, books: TeachBooks): Promise<void> {
    if (now.over === 'quit') return;
    this.starts();
    now.state = 'find';
    now.hint = OPEN;
    now.since = this.needs.now();
    this.show();
    if (!(await this.needs.wire())) {
      this.error = 'Chrome에 연결하지 못했어요. 권한 탭의 Chrome 직접 연결을 확인해 주세요';
      return;
    }
    const end = await this.follow(now);
    const { watch } = now;
    if (end === 'quit') return;
    if (!watch || end === 'idle') {
      this.error = '보여 준 동작이 없어서 그만뒀어요';
      return;
    }
    const photo = end === 'done' || end === 'late' ? await watch.photo() : null;
    const url = now.at?.url ?? '';
    const taught = await watch.end();
    this.keep(now, books, taught, { end, photo, url });
  }

  private async follow(now: Now): Promise<End> {
    for (;;) {
      if (now.over) return now.over;
      if (!this.needs.alive()) return 'lost';
      const { watch } = now;
      const began = !!watch && watch.seen.length > 0;
      if (began && watch.left) return 'away';
      if (began && watch.gone) return 'lost';
      const ms = this.needs.now() - now.since;
      if (began ? ms > LONG_MS : ms > IDLE_MS) return began ? 'late' : 'idle';
      if (!began) await this.find(now);
      this.needs.used();
      // 앞 창을 찾는 동안은 창을 읽는 데 시간이 들어 천천히
      await this.needs.wait(began ? LOOK_MS : LOOK_MS * 2);
    }
  }

  /** 첫 동작 전: 앞에 있는 Chrome 창의 탭으로 */
  private async find(now: Now): Promise<void> {
    const front = await this.needs.front();
    // 다른 앱(Moida)이 앞이면 보던 것을 그대로 둔다
    if (front === null) return;
    if (front === 'private' || !this.may(front.url)) {
      await this.leave(now, front === 'private' ? HINT.private : HINT.own);
      return;
    }
    const { at, watch } = now;
    if (watch && !watch.left && !watch.gone && at?.window === front.window && at.url === front.url)
      return;
    await this.leave(now, OPEN);
    const wire = await this.needs.wire();
    if (!wire || now.over) return;
    const { labels, eyes, wait } = this.needs;
    const may = (url: string) => this.may(url);
    const tools = { labels, eyes, may, wait, now: this.needs.now };
    const next = await TeachWatch.open(wire, front.url, front.title, tools).catch(() => null);
    if (!next) return;
    next.changed = () => this.show();
    Object.assign(now, { watch: next, at: front, state: 'watch', hint: '' });
    this.show();
  }

  private async leave(now: Now, hint: string): Promise<void> {
    const { watch } = now;
    if (!watch && now.hint === hint) return;
    Object.assign(now, { watch: null, at: null, state: 'find', hint });
    this.show();
    await watch?.close().catch(() => null);
  }

  private may(url: string): boolean {
    try {
      this.needs.check(url);
      return /^https?:/.test(url);
    } catch {
      return false;
    }
  }

  private keep(
    now: Now,
    books: TeachBooks,
    taught: Taught,
    { end, photo, url }: { end: End; photo: string | null; url: string },
  ): void {
    const { site, steps, proof, secret, away, guesses, unread } = taught;
    if (steps.length === 0) {
      this.error = '본 동작이 없어요. 보여 줄 화면에서 눌러야 배워요';
      return;
    }
    const name = now.name || guessName(steps);
    books.maps.named(guesses);
    const made = books.routines.teach({ app: '', site }, name, steps, {
      proof,
      url: startUrl(url),
    });
    const id = RoutineBook.id(made);
    this.shown = {
      ...{ id, photo, ms: this.needs.now() - now.since, chatId: now.chatId },
      notes: [
        away && `다른 사이트로 옮겨 가서 거기까지 봤어요 (${away}). 그곳의 일은 따로 보여 주세요`,
        NOTE[end],
        secret && '비밀번호 칸은 보지 않았어요',
        unread.length > 0 && '이름을 못 읽은 곳이 있어요. 아래에 이름을 알려 주세요',
      ].filter((n): n is string => !!n),
    };
    this.unread = { id, list: unread };
    this.show();
    this.ready();
  }

  show(): void {
    const { now, shown, error, after } = this;
    this.changed({
      now: now && {
        ...{ state: now.state, name: now.name, hint: now.hint },
        site: now.at ? LabelBook.site(now.at.url) : '',
        lines: (now.watch?.seen ?? []).map(seenLine),
      },
      items: this.items,
      ...{ shown, error, after },
    });
  }
}
