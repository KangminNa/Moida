import type { VerbContext } from '../hands';
import { LabelBook } from '../label-book';
import type { AppFeature, NoteBook, NotePlace } from '../note-book';
import type { DeskBrowser } from './desk-browser';
import type { DeskWindowFull } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskSight } from './desk-sight';
import type { DeskTabs } from './desk-tabs';
import type { DeskWindow } from './desk-watch';
import { FlightRoutine } from './flight-routine';
import type { PilotAct } from './pilot-answer';
import { ACTS_MAX, TrailMask } from './trail-mask';

// 앱별 사용법 (V3b 2026-12-22, docs/허브.md 5r장). 화면을 보며 일하는 모델에게 지금 앱이나 사이트의 사용법을 참고로 주고,
// 일이 끝나면 무엇을 눌러 어떻게 됐는지의 자취를 서버로 보낸다. 자취에는 친 글과 받는 사람이 없다 (trail-mask.ts).
// 기능 카드(V5c, 5z-2장)는 Moda가 고른 것 하나를, 고르지 않았으면 그 자리의 것을 되는 만큼 준다.
// 거절 · 멈춤으로 끝난 일은 보내지 않는다. 시크릿 창은 탭을 읽을 수 없어 자리를 모르는 창으로 두고 배우지 않는다

/** 자취에 싣는 차례의 수 (서버의 한도와 같다) */
const TURNS_MAX = 40;
/** hub_look에 싣는 해낸 일의 수 */
const DONE_MAX = 20;
/** 이만큼 헛디뎠으면 끝내 해냈어도 막혔던 일 */
const SLIPS = 2;
/** 고르지 않았을 때 카드에 쓰는 글자 수. 넘는 카드는 이름과 언제 쓰는지만 */
const CARDS_MAX = 2500;
const HOST = /^(?=.{4,253}$)([a-z0-9-]+\.)+([a-z]{2,63}|xn--[a-z0-9-]+)$/;

/** hub_look의 note: 사용법의 줄, 고를 기능의 이름, 정답지가 있는 일의 이름 */
export interface LookNote extends NotePlace {
  readonly lines: readonly string[];
  readonly features: readonly Pick<AppFeature, 'name' | 'when'>[];
  /** 카드는 없어도 여기서 해낸 적이 있어 정답지가 있는 일 */
  readonly done: readonly string[];
}

export class DeskNotes {
  private book: NoteBook | null = null;

  constructor(
    private readonly browser: DeskBrowser,
    private readonly tabs: DeskTabs,
    private readonly sight: Pick<DeskSight, 'place'>,
  ) {}

  /** 서버에 붙을 때마다 그 서버의 책으로 */
  use(book: NoteBook): void {
    this.book = book;
  }

  open(ctx: VerbContext, feature: string | null): FlightNotes {
    const place = (w: DeskWindow, was: Seat | null) => this.place(w, ctx, was);
    return new FlightNotes(this.book, place, ctx.scriptId, feature, this.sight);
  }

  /** 이 일에서 쓰고 배우는 순서 (D1c-2) */
  routine(feature: string | null, goal: string): FlightRoutine {
    return new FlightRoutine(this.book?.routines ?? null, feature, goal);
  }

  /** hub_look의 app: 그 앱(브라우저면 보이는 창의 사이트)의 사용법과 기능 카드의 이름 */
  async about(
    raw: unknown,
    windows: readonly { id: string; app: string; title: string; front: boolean; hidden: boolean }[],
    ctx: VerbContext,
  ): Promise<LookNote | null> {
    const app = DeskPolicy.app(raw)?.toLowerCase();
    if (!app || !this.book) return null;
    if (!DeskPolicy.browser(app)) return this.noteOf({ app, site: '' });
    const mine = windows.filter((w) => !w.hidden && w.app.toLowerCase() === app);
    const w = mine.find((one) => one.front) ?? mine[0];
    const place = w ? await this.place({ ...w, window: w.id }, ctx, null) : null;
    return place && this.noteOf(place);
  }

  private noteOf({ app, site }: NotePlace): LookNote | null {
    const lines = this.book?.find({ app, site })?.lines ?? [];
    const cards = this.book?.cards({ app, site }) ?? [];
    const features = cards.map(({ name, when }) => ({ name, when }));
    const done = (this.book?.routines.at({ app, site }) ?? [])
      .map((r) => r.feature)
      .filter((name) => !features.some((f) => f.name === name))
      .slice(0, DONE_MAX);
    if (lines.length + features.length + done.length === 0) return null;
    return { app, site, lines, features, done };
  }

  /** 창의 자리: 앱 이름이나 사이트. was와 같은 사이트면 시크릿인지 다시 보지 않는다 */
  private async place(w: DeskWindow, ctx: VerbContext, was: Seat | null): Promise<Seat | null> {
    if (!DeskPolicy.browser(w.app, w.bundle))
      return { app: w.app.toLowerCase(), site: '', window: w.window };
    const url = await this.browser.url(w, ctx.signal);
    const site = url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
    if (!HOST.test(site)) return null;
    if (was?.window === w.window && was.site === site) return was;
    const tabs = await this.tabs.of(w, ctx).catch(() => []);
    const home = new URL(url as string).origin;
    return tabs.length > 0 ? { app: '', site, window: w.window, home } : null;
  }
}

interface Seat extends NotePlace {
  readonly window: string;
  /** 브라우저면 그 사이트의 처음 주소 */
  readonly home?: string;
}

interface Turn {
  readonly key: string;
  readonly say: string;
  readonly acts: readonly PilotAct[];
  readonly where: readonly (string | null)[];
  /** 마지막 동작이 안 된 까닭 (code) */
  readonly failed: string | null;
}

/** 일 하나의 사용법과 자취 */
export class FlightNotes {
  private seat: Seat | null = null;
  /** 하던 창의 자리와 크기: 누른 곳을 말로 바꾼다 */
  private rect: DeskWindowFull['rect'];
  private readonly told = new Set<string>();
  /** 자리마다 보여 준 사용법의 판 */
  private readonly shown = new Map<string, number>();
  /** Moda가 고른 카드를 보여 준 자리와 그 판 */
  private card: { readonly key: string; readonly revision: number } | null = null;
  private readonly turns: Turn[] = [];
  private slips = 0;

  constructor(
    private readonly book: NoteBook | null,
    private readonly place: (w: DeskWindow, was: Seat | null) => Promise<Seat | null>,
    private readonly scriptId: string,
    private readonly feature: string | null,
    private readonly sight: Pick<DeskSight, 'place'>,
  ) {}

  /** 지금 자리가 브라우저 안이면 그 사이트 */
  get site(): string {
    return this.seat?.site ?? '';
  }

  /** 지금 자리 (시크릿 창 · 모르는 창이면 null) */
  get here(): NotePlace | null {
    return this.seat;
  }

  /** 하던 창이 정해졌다 */
  async at(w: DeskWindowFull | null): Promise<void> {
    this.rect = w?.rect;
    if (w && this.book) this.seat = await this.place(w, this.seat);
  }

  /** 앱이 새로 연 탭: 창을 보지 않아도 어느 사이트인지 안다 (시크릿 창이 아니다) */
  on(url: string): void {
    const site = LabelBook.site(url);
    if (this.book && HOST.test(site))
      this.seat = { app: '', site, window: '', home: new URL(url).origin };
  }

  /** 새 모델이 처음 읽는다: 앞에 알린 것도 다시 */
  begin(): string[] {
    this.told.clear();
    const text = this.more();
    return text ? [text] : [];
  }

  /** 지금 자리의 사용법 가운데 이 모델에게 아직 알리지 않은 것 */
  more(): string {
    const seat = this.seat;
    const key = seat ? FlightNotes.key(seat) : '';
    if (!seat || !this.book || this.told.has(key)) return '';
    this.told.add(key);
    const note = this.book.find(seat);
    if (note) this.shown.set(key, note.revision);
    const where = `(${seat.app || seat.site}, 참고)`;
    return [
      ...(note ? [`사용법 ${where}: ${note.lines.join(' / ')}`] : []),
      ...this.cards(this.book.cards(seat), key, where),
    ].join('\n');
  }

  /** 고른 카드 하나와 나머지의 이름. 고르지 않았거나 그 이름이 없으면 자리가 되는 만큼 */
  private cards(all: readonly AppFeature[], key: string, where: string): string[] {
    const picked = all.find((f) => f.name === this.feature);
    if (picked) this.card = { key, revision: picked.revision };
    const full: string[] = [];
    const rest: string[] = [];
    let room = CARDS_MAX;
    for (const f of picked ? [picked, ...all.filter((one) => one !== picked)] : all) {
      const steps = f.steps.map((s, i) => `${i + 1}. ${s}`).join(' / ');
      const text = `[${f.name}] 언제: ${f.when} / 하는 법: ${steps} / 끝난 모습: ${f.done}`;
      const fits = picked ? f === picked : text.length <= room;
      if (fits) {
        full.push(text);
        room -= text.length;
      } else rest.push(`${f.name}(${f.when})`);
    }
    return [
      ...(full.length > 0 ? [`기능 ${where}:\n${full.join('\n')}`] : []),
      ...(rest.length > 0 ? [`다른 기능: ${rest.join(' / ')}`] : []),
    ];
  }

  /** 배운 순서로 한꺼번에 한 것은 차례 하나에 싣는 만큼씩 나눈다 */
  did(say: string, acts: readonly PilotAct[], failed: string | null): void {
    if (!this.seat) return;
    const key = FlightNotes.key(this.seat);
    for (let i = 0; i === 0 || i < acts.length; i += ACTS_MAX) {
      const some = acts.slice(i, i + ACTS_MAX);
      const last = i + ACTS_MAX >= acts.length;
      const where = some.map((a) => this.where(a));
      this.turns.push({ key, say, acts: some, where, failed: last ? failed : null });
    }
  }

  /** 누른 곳이 하던 창의 어디쯤인가 (아홉으로 나눈 하나). 창 밖이거나 창의 크기를 모르면 null */
  private where(act: PilotAct): string | null {
    const spot = act.kind === 'click' || act.kind === 'double' ? act : null;
    const at = spot ?? (act.kind === 'send' ? act.at : null);
    const { rect } = this;
    if (!at || !rect) return null;
    try {
      const p = this.sight.place(at.x, at.y);
      const x = ['왼쪽', '가운데', '오른쪽'][Math.floor(((p.x - rect.x) * 3) / rect.w)];
      const y = ['위', '중간', '아래'][Math.floor(((p.y - rect.y) * 3) / rect.h)];
      return x && y ? `${x} ${y}` : null;
    } catch {
      return null;
    }
  }

  /** 헛디뎠다. gaveUp이면 모델이 두 손 들어 다음 모델로 */
  slip(gaveUp = false): void {
    this.slips += gaveUp ? SLIPS : 1;
  }

  /** 일이 끝났다: 가장 오래 일한 자리의 차례만 가려서 보낸다 */
  end(ok: boolean, turns: number, ms: number): void {
    if (this.seat?.home) this.book?.worked(this.seat.home);
    const count = new Map<string, number>();
    for (const t of this.turns) count.set(t.key, (count.get(t.key) ?? 0) + 1);
    const [top] = [...count].sort((a, b) => b[1] - a[1]);
    if (!top || !this.book) return;
    const [key] = top;
    const mask = new TrailMask(this.turns.flatMap((t) => t.acts));
    const [app = '', site = ''] = key.split('\n');
    const revision = this.shown.get(key);
    this.book.send({
      scriptId: this.scriptId,
      ...(site ? { site } : { app }),
      ok,
      stuck: ok && this.slips >= SLIPS,
      ...(revision === undefined ? {} : { noteRevision: revision }),
      ...(this.card?.key === key && this.feature
        ? { feature: this.feature, featureRevision: this.card.revision }
        : {}),
      turns,
      ms: Math.max(0, Math.round(ms)),
      trail: this.turns
        .filter((t) => t.key === key)
        .slice(-TURNS_MAX)
        .map((t) => ({ say: mask.text(t.say), acts: mask.acts(t.acts, t.failed, t.where) })),
    });
  }

  private static key(place: NotePlace): string {
    return `${place.app}\n${place.site}`;
  }
}
