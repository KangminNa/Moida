import { HandError } from '../hands';
import { type IconLabel, LabelBook } from '../label-book';
import type { MapBook, MapPlace } from '../map-book';
import { IconGuess, type PageMind } from '../page/icon-guess';
import { findNamed } from '../page/page-find';
import { PageHands } from '../page/page-hands';
import { PageMap, type SpotAt } from '../page/page-map';
import { PagePick } from '../page/page-pick';
import { PageSent } from '../page/page-sent';
import type { PageItem } from '../page/page-shapes';
import { PageTab } from '../page/page-tab';
import { PageView } from '../page/page-view';
import { PageLost, type PageWire } from '../page/page-wire';
import { WalkGuard } from './walk-guard';
import { type ShutWhy, WalkRule } from './walk-rule';

// 사이트의 메뉴를 미리 열어 보고 지도(map-book.ts)로 남긴다 (docs/허브.md 8n-9장). 사람이 사이트마다 한 번 눌러 시작하고,
// 뒤에서 여는 새 탭에서 한다. 무엇을 열지는 정한 규칙(walk-rule.ts)이 정하고 바꾸는 요청은 walk-guard.ts가 막는다

/** done(다 봄) · limit(한도) · login(로그인이 풀림) · stopped(사람이 멈춤) · lost(탭이나 Chrome이 닫힘) · empty(열 메뉴가 없음) */
export type WalkWhy = 'done' | 'limit' | 'login' | 'stopped' | 'lost' | 'empty';

export interface WalkShut {
  readonly name: string;
  readonly why: ShutWhy;
}

export interface WalkEnd {
  readonly why: WalkWhy;
  /** 기억한 화면의 수 */
  readonly pages: number;
  readonly ms: number;
  readonly shut: readonly WalkShut[];
}

export interface WalkTools {
  readonly maps: MapBook;
  /** 그 주소에서 아는 아이콘 이름 */
  readonly labels: (url: string) => readonly IconLabel[];
  /** 이름 없는 아이콘을 보는 모델. 첫 화면에서 한 번만 묻는다 */
  readonly eyes: PageMind | null;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly now: () => number;
}

interface Door {
  readonly path: readonly string[];
  readonly name: string;
  readonly id: number;
  readonly score: number;
}

const PAGES_MAX = 40;
const TIME_MS = 120_000;
const DEPTH_MAX = 5;
const SHUT_MAX = 12;
/** 같은 자리에서 나온 똑같은 화면은 이만큼만 기억한다 */
const SAME_MAX = 3;
/** 맨 뒤로 미루는 점수 */
const LATE = 10;
/** 페이지가 바뀌기를 · 요청이 잦아들기를 기다리는 시간 (ms) */
const SETTLE_MS = 2500;
const CALM_MS = 250;
/** 쓰는 화면을 여는 이름은 먼저 본다: 처음 하는 일에서 가장 모르는 곳이다 */
const WRITES = /새 |추가|작성|쓰기|등록|신청|^(new|add|create|write)\b/i;

type Seen = Pick<MapPlace, 'path' | 'opens'>;
const keyOf = (path: readonly string[]) => path.join('\n');

export class SiteWalk {
  private readonly seen: Seen[] = [];
  private readonly shut = new Map<string, WalkShut>();
  private readonly doors: Door[] = [];
  private readonly names = new Set<string>();
  /** 첫 화면에 있는 것 */
  private root: ReadonlySet<string> = new Set();
  /** 지금 있는 자리 */
  private here: readonly string[] = [];
  /** 마지막으로 누르려던 것이 덮여 있었다 */
  private covered = false;
  private readonly hands: PageHands;
  private readonly rule: WalkRule;
  private readonly from: number;

  private constructor(
    private readonly url: string,
    private readonly view: PageView,
    private readonly guard: WalkGuard,
    private readonly tools: WalkTools,
    private readonly signal: AbortSignal,
    private readonly told: (pages: number) => void,
  ) {
    this.hands = new PageHands(view, tools.wait, signal);
    this.rule = new WalkRule((at) => PageSent.near(at, url));
    this.from = tools.now();
  }

  static async go(
    wire: PageWire,
    url: string,
    tools: WalkTools,
    signal: AbortSignal,
    told: (pages: number) => void = () => {},
  ): Promise<WalkEnd> {
    const tab = await PagePick.blank(wire);
    const guard = new WalkGuard(wire, tab, (at) => PageSent.near(at, url), tools.now, tools.wait);
    const view = new PageView(tab, tools.wait, tools.now, tools.labels);
    const walk = new SiteWalk(url, view, guard, tools, signal, told);
    let why: WalkWhy;
    try {
      await guard.start();
      why = await walk.run();
    } catch (error) {
      if (!signal.aborted && !(error instanceof PageLost)) throw error;
      why = signal.aborted ? 'stopped' : 'lost';
    } finally {
      await guard.end();
    }
    return walk.end(why);
  }

  private async run(): Promise<WalkWhy> {
    await this.home();
    if (this.login()) return 'login';
    // 이름을 모르면 무엇을 여는지 알 수 없다
    await new IconGuess(this.tools.eyes, this.view).look(this.signal);
    await this.view.settled(SETTLE_MS, this.signal);
    const spots = PageMap.spots(this.view.page);
    this.root = new Set(spots.map(({ spot }) => spot.name));
    this.find([], spots);
    if (this.doors.length === 0) return 'empty';
    for (let door = this.next(); door; door = this.next()) {
      if (this.seen.length >= PAGES_MAX || this.tools.now() - this.from > TIME_MS) return 'limit';
      await this.enter(door);
      if (this.login()) return 'login';
      this.told(this.seen.length);
    }
    return 'done';
  }

  private end(why: WalkWhy): WalkEnd {
    const { maps, now } = this.tools;
    const site = LabelBook.site(this.url);
    // 눌러 보니 화면이 나온 아이콘은 메뉴가 맞다: 다음에 사람에게 묻지 않는다
    const sure = { sure: true, menu: true };
    const opened = (name: string) => this.seen.some((s) => s.path[0] === name);
    maps.named(
      this.view.guesses
        .filter((g) => g.site === site)
        .map((g) => (opened(g.name) ? { ...g, guess: sure } : g)),
    );
    // 지도는 나중에 본 것부터 모델에게 준다: 쓰는 화면이 먼저 가게
    const forms = (s: Seen) => s.opens.filter((o) => o.kind !== 'press').length;
    maps.saw(
      site,
      [...this.seen].sort((a, b) => Number(forms(a) > 0) - Number(forms(b) > 0)),
    );
    const shut = [...this.shut.values()].slice(0, SHUT_MAX);
    return { why, pages: this.seen.length, ms: now() - this.from, shut };
  }

  /** 먼저 볼 것: 얕은 곳, 쓰는 화면을 여는 것, 처음 보는 이름. 같으면 지금 자리에서 가까운 것 */
  private next(): Door | undefined {
    const near = (d: Door) =>
      keyOf(d.path) === keyOf(this.here.slice(0, d.path.length)) ? 0 : 0.2;
    this.doors.sort((a, b) => a.score + near(a) - b.score - near(b));
    return this.doors.shift();
  }

  private async enter(door: Door): Promise<void> {
    let was = await this.go(door);
    if (!was && this.covered) {
      // 앞에서 연 창이 메뉴를 덮었다: 처음부터 다시 간다
      await this.home();
      was = await this.go(door);
    }
    if (!was) return;
    const { before, held } = was;
    const path = [...door.path, door.name];
    this.here = path;
    // 막아서 열리지 않은 화면
    if (!/^https?:/.test(this.view.page?.url ?? '')) return this.note(door.name, 'held');
    const known = new Set(
      this.seen.filter((s) => this.above(s.path, path)).flatMap((s) => s.opens),
    );
    const old = new Set([...this.root, ...[...known].map((o) => o.name)]);
    const fresh = PageMap.spots(this.view.page).filter(
      ({ item: i, spot }) => !before.has(i.id) && !old.has(spot.name),
    );
    const list = WalkRule.list(fresh);
    const kept = fresh.filter(({ item: i }) => !list || i.kind !== 'press' || i.button);
    const opens = kept.map(({ spot }) => spot).filter((s) => PageMap.keeps(s.name));
    if (opens.length === 0) {
      if (this.guard.held > held) this.note(door.name, 'held');
      return;
    }
    if (this.twins(door, opens) >= SAME_MAX) return;
    this.seen.push({ path, opens });
    this.find(path, kept);
  }

  /** 옆의 것을 열어 나온 똑같은 화면의 수. 있으면 줄마다 같은 화면인 목록이라 남은 옆의 것은 맨 뒤로 미룬다 */
  private twins(door: Door, opens: Seen['opens']): number {
    const names = (s: Seen['opens']) => keyOf(s.map((o) => o.name));
    const beside = (path: readonly string[]) => keyOf(path) === keyOf(door.path);
    const same = this.seen.filter(
      (s) => beside(s.path.slice(0, -1)) && names(s.opens) === names(opens),
    ).length;
    if (same === 0) return 0;
    for (const [i, d] of this.doors.entries())
      if (beside(d.path) && d.score < LATE) this.doors[i] = { ...d, score: d.score + LATE };
    return same;
  }

  /** 가서 누른다. 누르기 전에 있던 것과 그때까지 막은 수 */
  private async go(door: Door): Promise<{ before: ReadonlySet<number>; held: number } | null> {
    this.covered = false;
    const item = await this.reach(door);
    if (!item) return null;
    const before = new Set([...(this.view.page?.items.values() ?? [])].map((i) => i.id));
    const { held } = this.guard;
    return (await this.press(item)) ? { before, held } : null;
  }

  private above(a: readonly string[], b: readonly string[]): boolean {
    return a.length < b.length && keyOf(a) === keyOf(b.slice(0, a.length));
  }

  /** 여기서 열어 볼 것들을 적어 둔다 */
  private find(path: readonly string[], spots: readonly SpotAt[]): void {
    const { page } = this.view;
    if (!page) return;
    for (const at of spots) {
      const { name } = at.spot;
      const opens = this.rule.opens(page, at);
      if (typeof opens === 'string') this.note(name, opens);
      if (opens !== true || path.includes(name) || path.length >= DEPTH_MAX) continue;
      const again = this.names.has(name) ? 3 : 0;
      this.names.add(name);
      const score = path.length + again - (WRITES.test(name) ? 1.5 : 0);
      this.doors.push({ path, name, id: at.item.id, score });
    }
  }

  private note(name: string, why: ShutWhy): void {
    if (PageMap.keeps(name) && !this.shut.has(name)) this.shut.set(name, { name, why });
  }

  /** 그것이 보이는 데까지 간다. 못 가면 null */
  private async reach(door: Door): Promise<PageItem | null> {
    const now = this.view.page?.where(door.id);
    if (now && now.n > 0 && PageMap.spots(this.view.page).some((s) => s.item === now)) return now;
    const way = [...door.path, door.name];
    let at = way.findLastIndex((name, i) => this.on(way.slice(0, i)) && this.named(name) !== null);
    if (at < 0) {
      await this.home();
      at = 0;
    }
    for (; at < way.length - 1; at++) {
      const step = this.named(way[at] ?? '');
      if (!step || !(await this.press(step))) return null;
      this.here = way.slice(0, at + 1);
    }
    return this.named(door.name);
  }

  private on(path: readonly string[]): boolean {
    return keyOf(path) === keyOf(this.here.slice(0, path.length));
  }

  /** 이름이 하나로 정해지는 것만 */
  private named(name: string): PageItem | null {
    const { page } = this.view;
    const found = page ? findNamed(page, name, 'press').filter((i) => i.n > 0) : [];
    return found.length === 1 ? (found[0] ?? null) : null;
  }

  /** 누르고 멈출 때까지 읽는다. 덮여 있거나 사라져 누르지 못했으면 false */
  private async press(item: PageItem): Promise<boolean> {
    try {
      await this.hands.click(item);
    } catch (error) {
      if (!(error instanceof HandError)) throw error;
      this.covered = true;
      return false;
    }
    await this.calm();
    await this.guard.sweep();
    return true;
  }

  private async home(): Promise<void> {
    await this.guard.open(this.url);
    await this.calm();
    this.guard.shut();
    this.here = [];
  }

  /** 요청이 잦아들고 페이지가 멈출 때까지. 뜬 확인 창은 아니라고 답한다 */
  private async calm(): Promise<void> {
    const { now, wait } = this.tools;
    const from = now();
    const { tab } = this.view;
    do {
      this.signal.throwIfAborted();
      await wait(CALM_MS);
      if (tab.dialog) await tab.reply(tab.dialog.type === 'beforeunload');
    } while (now() - Math.max(this.guard.last, from) < CALM_MS && now() - from < SETTLE_MS);
    await this.view.settled(SETTLE_MS, this.signal);
    if (!tab.dialog) return;
    await tab.reply(tab.dialog.type === 'beforeunload');
    await this.view.settled(SETTLE_MS, this.signal);
  }

  /** 비밀번호 칸이 나왔다: 로그인이 풀렸다 */
  private login(): boolean {
    return [...(this.view.page?.items.values() ?? [])].some((i) => i.secret);
  }
}
