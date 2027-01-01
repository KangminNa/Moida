import type { BookFile } from '../book-file';
import type { IconLabel } from '../label-book';
import { LabelBook } from '../label-book';
import type { MapBook, MapSpot } from '../map-book';
import type { PageMind } from '../page/icon-guess';
import type { PageWire } from '../page/page-wire';
import { SiteWalk, type WalkEnd, type WalkShut, type WalkWhy } from './site-walk';
import type { VisitBook } from './visit-book';

/** 메뉴를 알아본 사이트 하나 */
export interface WalkedSite {
  readonly site: string;
  readonly url: string;
  readonly at: string;
  readonly ms: number;
  readonly pages: number;
  readonly why: WalkWhy;
  readonly shut: readonly WalkShut[];
}

/** 앱의 연결 화면 (core → 앱 walks) */
export interface WalksView {
  /** 지금 알아보는 사이트와 본 화면의 수 */
  readonly now: { readonly site: string; readonly pages: number } | null;
  readonly items: readonly WalkedSite[];
  /** 펼쳐 본 사이트의 지도 */
  readonly see: {
    readonly site: string;
    readonly places: readonly {
      readonly path: readonly string[];
      /** 그 화면의 칸. 고르는 칸은 고를 것까지 */
      readonly fields: readonly string[];
    }[];
  } | null;
  readonly error: { readonly site: string; readonly text: string } | null;
}

/** 이 컴퓨터에 두는 것들. 서버 · 기기마다 따로다 */
export interface WalkBooks {
  readonly maps: MapBook;
  readonly walks: BookFile<WalkedSite>;
  readonly visits: VisitBook;
}

export interface WalkNeeds {
  /** 직접 연결. 꺼져 있으면 켜고 붙는다. 못 붙으면 null */
  readonly wire: () => Promise<PageWire | null>;
  /** 연결을 쓰는 중이라고 알린다 */
  readonly used: () => void;
  /** 열면 안 되는 주소(Moida의 화면)면 던진다 */
  readonly check: (url: string) => void;
  readonly labels: (url: string) => readonly IconLabel[];
  readonly eyes: PageMind | null;
  readonly wait: (ms: number) => Promise<unknown>;
}

const SITES_MAX = 100;
/** 고르는 칸에서 보이는 것의 수 */
const OPTIONS_MAX = 3;
/** 화면을 하나도 못 봤을 때 보이는 글 */
const NONE: Readonly<Partial<Record<WalkWhy, string>>> = {
  login: '로그인 화면이 나왔어요. Chrome에서 로그인하고 다시 눌러 주세요',
  lost: 'Chrome의 탭이 닫혀서 멈췄어요',
};

// 메뉴 알아보기 (docs/허브.md 8n-9장): 사람이 사이트에서 누를 때만 시작하고 한 번에 하나만 한다. 알아본 것은 이 컴퓨터에만 둔다
export class HubWalks {
  changed: (view: WalksView) => void = () => {};
  private books: WalkBooks | null = null;
  private now: { site: string; pages: number; stop: AbortController } | null = null;
  private seeing: string | null = null;
  private error: WalksView['error'] = null;

  constructor(
    private readonly needs: WalkNeeds,
    private readonly go = SiteWalk.go,
  ) {}

  /** 서버에 붙을 때마다 그 서버의 책으로 */
  use(books: WalkBooks): void {
    this.books = books;
    this.show();
  }

  get visits(): VisitBook | null {
    return this.books?.visits ?? null;
  }

  /** 알아본 적이 있거나 알아보는 중인가 */
  knows(site: string): boolean {
    return this.now?.site === site || !!this.books?.walks.list.some((w) => w.site === site);
  }

  async start(url: string): Promise<void> {
    const site = LabelBook.site(url);
    if (this.now || !this.books || !site) return;
    const { books } = this;
    const stop = new AbortController();
    this.now = { site, pages: 0, stop };
    this.error = null;
    this.show();
    try {
      this.needs.check(url);
      const wire = await this.needs.wire();
      if (stop.signal.aborted) return;
      if (wire) this.ended(books, site, url, await this.walk(wire, url, stop.signal));
      else
        this.fail(site, 'Chrome에 연결하지 못했어요. 권한 탭의 Chrome 직접 연결을 확인해 주세요');
    } catch (error) {
      console.warn(`허브: 메뉴를 알아보지 못했어요 (${(error as Error).message})`);
      this.fail(site, '메뉴를 알아보지 못했어요');
    } finally {
      this.now = null;
      this.show();
    }
  }

  stop(): void {
    this.now?.stop.abort();
  }

  see(site: string | null): void {
    this.seeing = site;
    this.show();
  }

  /** 지도를 지웠다 */
  forget(site: string): void {
    const walks = this.books?.walks;
    walks?.put(
      'local',
      walks.list.filter((w) => w.site !== site),
    );
    if (this.seeing === site) this.seeing = null;
    this.show();
  }

  private walk(wire: PageWire, url: string, signal: AbortSignal): Promise<WalkEnd> {
    const { labels, eyes, wait, used } = this.needs;
    const maps = (this.books as WalkBooks).maps;
    return this.go(wire, url, { maps, labels, eyes, wait, now: Date.now }, signal, (pages) => {
      used();
      if (this.now) this.now.pages = pages;
      this.show();
    });
  }

  private ended(books: WalkBooks, site: string, url: string, end: WalkEnd): void {
    if (end.pages === 0) {
      const none = NONE[end.why];
      if (end.why === 'stopped') return;
      // 열 메뉴가 없는 사이트는 다시 권하지 않는다
      if (!none) books.visits.decline(site);
      this.fail(site, none ?? '열어 볼 메뉴를 찾지 못했어요');
      return;
    }
    const one = { site, url, at: new Date().toISOString(), ...end };
    const rest = books.walks.list.filter((w) => w.site !== site);
    books.walks.put('local', [one, ...rest].slice(0, SITES_MAX));
  }

  private static fields(opens: readonly MapSpot[]): string[] {
    return opens
      .filter((o) => o.kind !== 'press')
      .map(({ name, options }) => {
        const some = options?.slice(0, OPTIONS_MAX).join(' · ');
        return some ? `${name}(${some})` : name;
      });
  }

  private fail(site: string, text: string): void {
    this.error = { site, text };
  }

  private show(): void {
    const { now, books, seeing: site, error } = this;
    const places = (site && books?.maps.of(site)) || [];
    this.changed({
      now: now && { site: now.site, pages: now.pages },
      items: books?.walks.list ?? [],
      see: site
        ? { site, places: places.map((p) => ({ path: p.path, fields: HubWalks.fields(p.opens) })) }
        : null,
      error,
    });
  }
}
