import type { VerbContext } from '../hands';
import type { AppNote, NoteBook, NotePlace } from '../note-book';
import type { DeskBrowser } from './desk-browser';
import { DeskPolicy } from './desk-policy';
import type { DeskTabs } from './desk-tabs';
import type { DeskWindow } from './desk-watch';
import type { PilotAct } from './pilot-answer';
import { TrailMask } from './trail-mask';

// 앱별 사용법 (V3b 2026-12-22, docs/허브.md 5r장). 화면을 보며 일하는 모델에게 지금 앱이나 사이트의 사용법을 참고로 주고,
// 일이 끝나면 무엇을 눌러 어떻게 됐는지의 자취를 서버로 보낸다. 자취에는 친 글과 받는 사람이 없다 (trail-mask.ts).
// 거절 · 멈춤으로 끝난 일은 보내지 않는다. 시크릿 창은 탭을 읽을 수 없어 자리를 모르는 창으로 두고 배우지 않는다

/** 자취에 싣는 차례의 수 (서버의 한도와 같다) */
const TURNS_MAX = 40;
/** 이만큼 헛디뎠으면 끝내 해냈어도 막혔던 일 */
const SLIPS = 2;
const HOST = /^(?=.{4,253}$)([a-z0-9-]+\.)+([a-z]{2,63}|xn--[a-z0-9-]+)$/;

export class DeskNotes {
  private book: NoteBook | null = null;

  constructor(
    private readonly browser: DeskBrowser,
    private readonly tabs: DeskTabs,
  ) {}

  /** 서버에 붙을 때마다 그 서버의 책으로 */
  use(book: NoteBook): void {
    this.book = book;
  }

  open(ctx: VerbContext): FlightNotes {
    return new FlightNotes(this.book, (w, was) => this.place(w, ctx, was), ctx.scriptId);
  }

  /** hub_look의 app: 그 앱(브라우저면 보이는 창의 사이트)의 사용법 */
  async about(
    raw: unknown,
    windows: readonly { id: string; app: string; title: string; front: boolean; hidden: boolean }[],
    ctx: VerbContext,
  ): Promise<AppNote | null> {
    const app = DeskPolicy.app(raw)?.toLowerCase();
    if (!app || !this.book) return null;
    if (!DeskPolicy.browser(app)) return this.book.find({ app, site: '' });
    const mine = windows.filter((w) => !w.hidden && w.app.toLowerCase() === app);
    const w = mine.find((one) => one.front) ?? mine[0];
    const place = w ? await this.place({ ...w, window: w.id }, ctx, null) : null;
    return place && this.book.find(place);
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
    return tabs.length > 0 ? { app: '', site, window: w.window } : null;
  }
}

interface Seat extends NotePlace {
  readonly window: string;
}

interface Turn {
  readonly key: string;
  readonly say: string;
  readonly acts: readonly PilotAct[];
  /** 마지막 동작이 안 된 까닭 (code) */
  readonly failed: string | null;
}

/** 일 하나의 사용법과 자취 */
export class FlightNotes {
  private seat: Seat | null = null;
  private readonly told = new Set<string>();
  /** 자리마다 보여 준 사용법의 판 */
  private readonly shown = new Map<string, number>();
  private readonly turns: Turn[] = [];
  private slips = 0;

  constructor(
    private readonly book: NoteBook | null,
    private readonly place: (w: DeskWindow, was: Seat | null) => Promise<Seat | null>,
    private readonly scriptId: string,
  ) {}

  /** 지금 자리가 브라우저 안이면 그 사이트 */
  get site(): string {
    return this.seat?.site ?? '';
  }

  /** 하던 창이 정해졌다 */
  async at(w: DeskWindow | null): Promise<void> {
    if (w && this.book) this.seat = await this.place(w, this.seat);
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
    const note = seat && !this.told.has(key) ? this.book?.find(seat) : null;
    if (!note) return '';
    this.told.add(key);
    this.shown.set(key, note.revision);
    return `사용법 (${note.app || note.site}, 참고): ${note.lines.join(' / ')}`;
  }

  did(say: string, acts: readonly PilotAct[], failed: string | null): void {
    if (this.seat) this.turns.push({ key: FlightNotes.key(this.seat), say, acts, failed });
  }

  /** 헛디뎠다. gaveUp이면 모델이 두 손 들어 다음 모델로 */
  slip(gaveUp = false): void {
    this.slips += gaveUp ? SLIPS : 1;
  }

  /** 일이 끝났다: 가장 오래 일한 자리의 차례만 가려서 보낸다 */
  end(ok: boolean, turns: number, ms: number): void {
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
      turns,
      ms: Math.max(0, Math.round(ms)),
      trail: this.turns
        .filter((t) => t.key === key)
        .slice(-TURNS_MAX)
        .map((t) => ({ say: mask.text(t.say), acts: mask.acts(t.acts, t.failed) })),
    });
  }

  private static key(place: NotePlace): string {
    return `${place.app}\n${place.site}`;
  }
}
