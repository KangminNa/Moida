import { type IconLabel, type IconMark, LabelBook } from '../label-book';
import { IconGuess, type PageMind } from '../page/icon-guess';
import { pagePhoto } from '../page/page-photo';
import { PagePick } from '../page/page-pick';
import { PageTab } from '../page/page-tab';
import { PageView } from '../page/page-view';
import type { PageWire } from '../page/page-wire';
import type { Proof, RoutineStep } from '../routine-book';
import { PageEar } from './teach-ear';
import { TeachSteps } from './teach-steps';
import type { TeachTie } from './teach-ties';

// 사람이 한 번 보여 주는 동안 (docs/허브.md 8r-2장): 보여 주는 탭과 거기서 열린 창을 함께 듣는다.
// 다른 사이트로 가면 거기서 멈춘다. 탭을 앞뒤로 옮기거나 페이지에 글을 쓰지 않는다

export interface TeachTools {
  readonly labels: (url: string) => readonly IconLabel[];
  readonly eyes: PageMind | null;
  /** 이 주소를 읽어도 되는가 (Moida의 화면 · 막은 사이트) */
  readonly may: (url: string) => boolean;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

export interface Taught {
  readonly site: string;
  readonly steps: readonly RoutineStep[];
  /** steps마다 하나 (teach-join.ts) */
  readonly ties: readonly TeachTie[];
  /** 시작할 때 보이던 칸들 */
  readonly first: ReadonlySet<string>;
  /** 끝난 모습 */
  readonly proof: Proof | null;
  /** 비밀 칸에 썼다 */
  readonly secret: boolean;
  /** 옮겨 간 다른 사이트 */
  readonly away: string | null;
  /** 그림을 보고 붙인 이름 가운데 누른 것 */
  readonly guesses: readonly IconLabel[];
  /** 이름을 모르는 아이콘과 그 번호 */
  readonly unread: readonly { readonly n: number; readonly mark: IconMark }[];
}

/** 새로 열린 창을 찾는 사이 (ms) */
const TABS_MS = 400;
/** 아이콘 이름을 묻는 횟수 */
const LOOKS_MAX = 3;

interface Open {
  readonly ear: PageEar;
  readonly guess: IconGuess;
  moves: number;
}

export class TeachWatch {
  /** 본 것이 바뀌었다 */
  changed: () => void = () => {};
  private readonly open = new Map<string, Open>();
  private readonly steps: TeachSteps;
  private at: Open | null = null;
  private away: string | null = null;
  private looks = 0;
  private asking = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly off = new AbortController();
  private readonly born = new Set<string>();

  private constructor(
    private readonly wire: PageWire,
    readonly site: string,
    private readonly tools: TeachTools,
  ) {
    this.steps = new TeachSteps(() => {
      const view = this.at?.ear.view;
      return { page: view?.page ?? null, lines: view?.lines ?? [] };
    });
  }

  /** 지금 보이는 그 탭을 보기 시작한다. 어느 탭인지 모르면 null */
  static async open(
    wire: PageWire,
    url: string,
    title: string,
    tools: TeachTools,
  ): Promise<TeachWatch | null> {
    const tab = await PagePick.find(wire, url, title, false);
    return tab && TeachWatch.on(wire, tab, url, tools);
  }

  /** 이 탭을 보기 시작한다 */
  static async on(
    wire: PageWire,
    tab: PageTab,
    url: string,
    tools: TeachTools,
  ): Promise<TeachWatch> {
    const watch = new TeachWatch(wire, LabelBook.site(url), tools);
    await watch.add(tab);
    watch.steps.start();
    watch.timer = setInterval(() => void watch.tabs().catch(() => null), TABS_MS);
    return watch;
  }

  /** 지금까지 본 것 */
  get seen(): readonly RoutineStep[] {
    return this.steps.seen;
  }

  /** 마지막으로 한 것과 지금까지 나온 결과 글 */
  get last(): TeachSteps['last'] {
    return this.steps.last;
  }

  /** 이 글을 그대로 썼다. 쓴 글은 지문으로만 견준다 */
  wrote(text: string): boolean {
    return this.steps.wrote(text);
  }

  get left(): string | null {
    return this.away;
  }

  /** 보던 탭이 모두 닫혔다 */
  get gone(): boolean {
    return this.open.size === 0;
  }

  /** 지금 화면의 사진 (data: 주소). 못 찍으면 null */
  async photo(): Promise<string | null> {
    const tab = this.at?.ear.tab;
    return tab ? pagePhoto(tab) : null;
  }

  /** 다 했다 */
  async end(): Promise<Taught> {
    await this.at?.ear.settled().catch(() => null);
    const steps = this.steps.end();
    const proof = this.steps.result();
    await this.close();
    const { site, away } = this;
    const pressed = new Set(steps.flatMap((s) => ('press' in s ? [s.press] : [])));
    const guesses = this.steps.icons.filter((l) => l.site === site && pressed.has(l.name));
    const { secret, unread } = this.steps;
    const { ties, first } = this.steps;
    return { site, steps, ties, first, proof, secret, away, guesses, unread };
  }

  async close(): Promise<void> {
    this.off.abort();
    if (this.timer) clearInterval(this.timer);
    await Promise.all([...this.open.values()].map((o) => o.ear.stop()));
    this.open.clear();
  }

  private async add(tab: PageTab): Promise<void> {
    const { tools } = this;
    const view = new PageView(tab, tools.wait, tools.now, tools.labels, (url) => this.mine(url));
    const ear: PageEar = new PageEar(tab, view, {
      before: (shown, key) => {
        this.at = one;
        this.steps.before(shown, key);
      },
      heard: (kind, at, more) => {
        this.at = one;
        this.steps.heard(kind, at, more);
        this.changed();
      },
      kept: (length, mark) => this.steps.kept(length, mark),
      read: () => this.read(one),
      wait: tools.wait,
      now: tools.now,
    });
    const one: Open = { ear, guess: new IconGuess(tools.eyes, view), moves: tab.moves };
    this.at ??= one;
    this.open.set(tab.id, one);
    await ear.start();
  }

  private mine(url: string): boolean {
    return this.tools.may(url);
  }

  private read(one: Open): void {
    const url = one.ear.view.page?.url ?? '';
    if (one.moves !== one.ear.tab.moves) {
      one.moves = one.ear.tab.moves;
      if (this.at === one) this.steps.moved();
      this.changed();
    }
    if (this.at === one) this.steps.look();
    if (/^https?:/.test(url) && LabelBook.site(url) !== this.site) this.leave(url);
    else void this.name(one);
  }

  /** 이름 없는 아이콘이 있으면 빠른 모델에게 묻는다 */
  private async name(one: Open): Promise<void> {
    const bare = one.ear.view.page?.icons().some(({ item }) => !item.name);
    if (!bare || this.asking || this.looks >= LOOKS_MAX) return;
    const view = one.ear.view;
    const was = view.guesses.length;
    this.asking = true;
    const asked = await one.guess.look(this.off.signal).catch(() => false);
    this.asking = false;
    if (asked) {
      this.looks += 1;
      this.steps.icons = [...this.steps.icons, ...view.guesses.slice(was)];
      this.changed();
    }
  }

  private leave(url: string): void {
    if (this.away) return;
    this.away = LabelBook.site(url);
    void this.close();
    this.changed();
  }

  /** 보던 탭에서 열린 창에 붙고, 닫힌 것은 뺀다 */
  private async tabs(): Promise<void> {
    if (this.away) return;
    const all = await PageTab.targets(this.wire);
    for (const id of this.open.keys())
      if (!all.some((t) => t.targetId === id)) this.open.delete(id);
    if (this.at && !this.open.has(this.at.ear.tab.id))
      this.at = [...this.open.values()].at(-1) ?? null;
    for (const t of all) {
      const from = t.openerId && this.open.has(t.openerId) && !this.open.has(t.targetId);
      if (!from || !/^https?:/.test(t.url) || LabelBook.site(t.url) !== this.site) continue;
      if (this.born.has(t.targetId)) continue;
      this.born.add(t.targetId);
      await this.add(await PageTab.open(this.wire, t.targetId));
    }
  }
}
