import { LabelBook } from '../label-book';
import { type MapBook, type MapPlace, type MapSpot, ROW } from '../map-book';
import type { PageAct } from './page-answer';
import { callName } from './page-find';
import type { PageItem } from './page-shapes';
import type { PageSnap } from './page-snap';
import type { PageView } from './page-view';

// 일하면서 사이트 지도를 그린다 (docs/허브.md 8n-6장): 누르기 전과 다음 누르기 전의 페이지를 견줘 새로 나온 것의 이름을 남긴다.
// 화면의 말만 남긴다: 표의 줄 · 날짜와 숫자가 든 것 · 긴 글 · 이번에 쓴 글은 자료라 두지 않는다. 보내는 일에서는 그리지 않는다

const NAME_MAX = 24;
const OPTIONS_MAX = 12;
/** 단추가 아닌 것이 한 번에 이보다 많이 나오면 메뉴가 아니라 목록이다 */
export const LIST_MAX = 20;
/** 날짜 · 시각 · 금액 · 건수 */
const DATA = /\d{2,}|\d\s*[년월일시분원건명개:.,/]/;

export interface SpotAt {
  readonly item: PageItem;
  readonly spot: MapSpot;
}

interface Pending {
  readonly path: readonly string[];
  readonly before: ReadonlySet<string>;
}

type Seen = Pick<MapPlace, 'path' | 'opens'>;

export class PageMap {
  /** 이번에 본 자리. 뒤의 것이 최근 */
  private seen: Seen[] = [];
  private pending: Pending | null = null;
  /** 마지막에 누른 것까지의 길 */
  private here: readonly string[] = [];
  private readonly wrote: string[] = [];
  private sent = false;
  private told = '';

  constructor(
    private readonly maps: MapBook | null,
    private readonly view: PageView,
    /** 배워도 되는 창인가. 시크릿 창이면 읽지도 남기지도 않는다 */
    private readonly known: () => boolean,
  ) {}

  private get book(): MapBook | null {
    return this.known() ? this.maps : null;
  }

  /** 지금 사이트의 지도. 이 모델에게 아직 알리지 않았을 때만 */
  lines(): string {
    const { site } = this;
    if (!this.book || !site || this.told === site) return '';
    this.told = site;
    return this.book.lines(site);
  }

  /** 누르기 바로 전. 돌려준 것을 누른 뒤 did에 넘긴다 */
  before(): ReadonlySet<string> {
    this.look();
    return new Set(PageMap.spots(this.view.page).map(({ spot }) => key(spot)));
  }

  /** 동작 하나를 했다. was는 누르기 전에 before가 준 것 */
  did(act: PageAct, name: string, sent: string | null, was?: ReadonlySet<string>): void {
    if (sent !== null) this.sent = true;
    if (act.kind === 'fill' && act.text.trim().length > 1) this.wrote.push(act.text.trim());
    if (was) this.pressed(name, was);
  }

  private pressed(name: string, before: ReadonlySet<string>): void {
    const on = clean(name);
    // 이름을 둘 수 없는 것(표의 줄 · 날짜가 든 것)은 방금 있던 자리의 줄로만 적는다
    this.here = on && this.fits(on) ? [...this.from(on), on] : [...this.here, ROW];
    this.pending = { path: this.here, before };
  }

  /** 이름으로 적은 것이 없었다. 지도의 그 자리에 있던 이름이면 지운다 */
  missed(name: string): void {
    this.book?.lost(this.site, this.here, clean(name));
  }

  /** 누른 뒤 나온 것을 적어 둔다 */
  look(): void {
    const { pending } = this;
    const { page } = this.view;
    if (!pending || !page) return;
    const fresh = PageMap.spots(page).filter(({ spot }) => !pending.before.has(key(spot)));
    const list = fresh.filter(({ item }) => item.kind === 'press' && !item.button);
    const opens = fresh
      .filter(({ item }) => list.length <= LIST_MAX || item.kind !== 'press' || item.button)
      .map(({ spot }) => spot)
      .filter((spot) => this.fits(spot.name));
    if (opens.length === 0) return;
    this.seen = this.seen.filter((s) => s.path.join('\n') !== pending.path.join('\n'));
    this.seen.push({ path: pending.path, opens });
  }

  /** 일이 끝났다. 해내지 못했어도 본 것은 본 것이다. refused는 사람이 그 이름이 아니라고 한 아이콘 */
  end(refused: ReadonlySet<string>): void {
    this.look();
    const { book, site, view } = this;
    if (!book || !site) return;
    book.named(view.guesses.filter((g) => g.site === site));
    book.unnamed(site, (l) => refused.has(l.mark.all));
    if (this.sent) return;
    const fits = (o: MapSpot) => !this.wrote.some((w) => o.name.includes(w) || w.includes(o.name));
    book.saw(
      site,
      this.seen.flatMap(({ path, opens }) => {
        const kept = opens.filter(fits);
        return kept.length > 0 ? [{ path, opens: kept }] : [];
      }),
    );
  }

  private get site(): string {
    return LabelBook.site(this.view.page?.url ?? '');
  }

  /** 이것이 나온 자리. 이번에 본 것 가운데 최근 것, 없으면 전에 본 것 하나 */
  private from(name: string): readonly string[] {
    const has = (p: Seen) => p.opens.some((o) => o.name === name);
    const now = this.seen.findLast(has);
    if (now) return now.path;
    const old = (this.book?.of(this.site) ?? []).filter(has);
    return old.length === 1 ? (old[0]?.path ?? []) : [];
  }

  private fits(name: string): boolean {
    return PageMap.keeps(name);
  }

  /** 화면의 말인가. 긴 글과 날짜 · 금액이 든 것은 자료다 */
  static keeps(name: string): boolean {
    return name.length <= NAME_MAX && !DATA.test(name);
  }

  /** 페이지의 누를 것 · 칸 · 고르는 목록. 같은 이름은 하나로 */
  static spots(page: PageSnap | null): SpotAt[] {
    const out = new Map<string, SpotAt>();
    for (const item of page?.items.values() ?? []) {
      if (item.secret || item.kind === 'file' || (!item.button && PageMap.row(page, item)))
        continue;
      const name = clean(callName(page, item));
      if (!name) continue;
      const spot: MapSpot =
        item.kind === 'press'
          ? { kind: 'press', name }
          : item.kind === 'select'
            ? { kind: 'select', name, ...options(item) }
            : { kind: 'field', name };
      if (!out.has(key(spot))) out.set(key(spot), { item, spot });
    }
    return [...out.values()];
  }

  /** 표의 줄에 든 누를 것은 자료다 */
  private static row(page: PageSnap | null, item: PageItem): boolean {
    if (item.kind !== 'press') return false;
    return !!page?.lines.some((l) => l.includes('|') && l.includes(`[${item.n}]`));
  }
}

const clean = (name: string) => name.replace(/["\n\s]+/g, ' ').trim();
const key = (s: MapSpot) => `${s.kind}\n${s.name}`;
const options = (item: PageItem) =>
  item.options.length <= OPTIONS_MAX && item.options.every((o) => o.length <= NAME_MAX)
    ? { options: item.options }
    : {};
