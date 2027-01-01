import type { IconLabel, IconMark } from '../label-book';
import { findNamed } from '../page/page-find';
import { PageMap } from '../page/page-map';
import { goesTo, soleOf } from '../page/page-reach';
import type { PageItem } from '../page/page-shapes';
import type { PageSnap } from '../page/page-snap';
import { PageWaste } from '../page/page-waste';
import type { Proof, RoutineStep } from '../routine-book';
import { type HeardKind, PageEar, type Shown, type Touched } from './teach-ear';
import { markOf } from './teach-page';
import { TeachProof } from './teach-proof';

// 들은 것을 배운 순서의 칸으로 (docs/허브.md 8r-2장). 화면의 말(단추 · 메뉴 · 목록에서 고른 것 · 칸의 이름)만 남긴다.
// 표의 줄 · 날짜 · 찾아 나온 사람처럼 일마다 다른 것은 이름을 두지 않고 "할 때마다 정함"으로 적는다

/** 일마다 다른 것을 누른 자리와, 이름을 못 읽은 자리에 대신 적는 말 */
export const EACH = '[이번에 고를 것]';
export const UNREAD = '[이름을 못 읽은 곳]';

/** 이보다 긴 것은 단추의 이름이 아니라 글이다 */
const NAME_MAX = 40;
/** 고를 것이 이보다 많으면 모양만 알게 앞의 몇 개 */
const OF_MAX = 8;
const OF_SOME = 3;

interface Did {
  readonly kind: 'press' | 'chose' | 'wrote' | 'key' | 'double' | 'right' | 'file';
  name: string;
  /** 고른 목록의 이름 · 키를 친 까닭 */
  readonly from: string;
  readonly each: boolean;
  /** 같은 이름이 여럿이라 줄을 정해야 한다 */
  readonly row: boolean;
  /** 이름이 같은 것 가운데 이 종류는 하나다 */
  readonly as: string;
  readonly id: number;
  /** 글이 없는 아이콘의 모양: 이름을 나중에 안다 */
  readonly mark: IconMark | null;
  /** 두 번 누르기의 앞 누르기 */
  gone: boolean;
  /** 누를 것으로 보이지 않았다: 누르고 나온 것이 있을 때만 남긴다 */
  readonly blank: boolean;
  /** 그 목록에 있던 것 */
  readonly of: readonly string[];
}

export class TeachSteps {
  /** 그림을 보고 붙인 이름들 */
  icons: readonly IconLabel[] = [];
  /** 비밀 칸에 썼다 */
  secret = false;
  private readonly waste: PageWaste;
  private readonly did: Did[] = [];
  private shown: Shown;
  private pending: Touched | null = null;
  /** 칸에서 Enter를 쳤다. 바로 단추가 눌리면 그 단추다 */
  private enter: Touched | null = null;
  private readonly marks = new Map<number, Set<number>>();
  private readonly proof = new TeachProof(this.marks);
  /** 앞의 누르기 바로 전의 페이지 */
  private was: PageSnap | null = null;
  private ended: readonly Did[] = [];

  /** view는 지금 보고 있는 페이지 (탭이 바뀌면 그 탭의 것) */
  constructor(private readonly view: () => Shown) {
    this.shown = view();
    const steps = this;
    this.waste = new PageWaste({
      get page() {
        return steps.shown.page;
      },
      get lines() {
        return steps.shown.lines;
      },
    });
  }

  start(): void {
    this.shown = this.view();
    this.waste.start();
  }

  /** 누르기 바로 전. 키로 누른 것은 앞의 Enter가 누른 것일 수 있어 아직 적지 않는다 */
  before(shown: Shown, key: boolean): void {
    if (!key) this.flush();
    this.shown = shown;
    this.waste.before();
    this.proof.before(shown.lines);
  }

  /** 페이지를 다시 읽었다 */
  look(): void {
    this.proof.look(this.view().lines);
  }

  /** 쓴 글의 지문. 이 글이 든 이름은 남기지 않는다 */
  kept(length: number, mark: number): void {
    this.marks.set(length, (this.marks.get(length) ?? new Set()).add(mark));
  }

  heard(kind: HeardKind, at: Touched, more: { index?: number; key?: boolean }): void {
    if (kind === 'down') {
      this.flush();
      this.pending = at;
    } else if (kind === 'click') this.clicked(at, more.key === true);
    else if (kind === 'double') this.doubled(at);
    else if (kind === 'right') this.push('right', at);
    else if (kind === 'drag') this.pending = null;
    else if (kind === 'wrote') this.wrote(at);
    else if (kind === 'chose') this.chose(at, more.index ?? -1);
    else if (kind === 'file') this.push('file', at);
    else if (kind === 'enter') {
      this.flush();
      this.enter = at;
    }
  }

  /** 다른 페이지로 갔다: 누른 것이 그렇게 했다 */
  moved(): void {
    if (this.pending) this.press(this.pending);
    this.pending = null;
    this.entered();
  }

  /** 지금까지 본 것 (보여 주는 중) */
  get seen(): readonly RoutineStep[] {
    return this.named(this.did).map(TeachSteps.step);
  }

  /** 마지막에 나온 결과 글 */
  result(): Proof | null {
    return this.proof.end();
  }

  /** 다 했다. 헛누른 것은 뺀다 */
  end(): readonly RoutineStep[] {
    this.flush();
    this.shown = this.view();
    this.waste.look();
    const wasted = this.waste.list();
    const kept = this.did.filter((d, i) => !wasted.has(i) && (!d.blank || this.waste.opened(i)));
    this.ended = this.named(kept);
    return this.ended.map(TeachSteps.step);
  }

  /** 끝난 뒤에도 이름을 모르는 아이콘과 그 번호(1부터) */
  get unread(): readonly { readonly n: number; readonly mark: IconMark }[] {
    return this.ended.flatMap((d, i) =>
      !d.name && !d.each && d.mark ? [{ n: i + 1, mark: d.mark }] : [],
    );
  }

  private clicked(at: Touched, key: boolean): void {
    if (key) {
      // 칸에서 친 Enter가 단추를 눌렀다
      this.enter = null;
      this.press(at);
    } else if (this.pending) this.press(this.pending);
    this.pending = null;
  }

  /** 놓지 않고 떠난 것: 누르는 순간 사라진 것이면 눌린 것이다 */
  private flush(): void {
    const { pending, view } = this;
    this.pending = null;
    const { item, gone } = pending ?? {};
    if (pending && (item ? !view().page?.where(item.id) : gone)) this.press(pending);
    this.entered();
  }

  private entered(): void {
    const at = this.enter;
    this.enter = null;
    const item = at?.item;
    if (!at || !item || item.kind === 'press' || item.secret) return;
    const now = this.view().page?.where(item.id);
    // 글을 여러 줄 쓰는 칸: 비었으면 보낸 것이고, 아니면 줄바꿈이다
    if (item.kind === 'rich' && !(now && !now.filled && this.did.some((d) => d.id === item.id)))
      return;
    this.add({ kind: 'key', name: 'enter', from: item.search ? 'search' : '', at });
  }

  private press(at: Touched): void {
    const { item } = at;
    // 칸을 누른 것은 뒤의 쓰기 · 고르기에 들어 있다
    if (item && item.kind !== 'press') return;
    this.push('press', at);
  }

  private doubled(at: Touched): void {
    const id = at.item?.id ?? -1;
    const last = this.did.at(-1);
    if (!last || last.id !== id || last.kind !== 'press') return;
    const first = this.did.at(-2);
    if (first?.id === id && first.kind === 'press') first.gone = true;
    this.did[this.did.length - 1] = { ...last, kind: 'double' };
  }

  private wrote(at: Touched): void {
    if (at.item?.secret) {
      this.secret = true;
      return;
    }
    this.add({ kind: 'wrote', name: PageEar.name(at), from: '', at });
  }

  private chose(at: Touched, index: number): void {
    const picked = at.item?.options[index]?.trim() ?? '';
    const name = this.typed(picked) ? '' : picked;
    const each = !name || DATA.test(name);
    const all = (at.item?.options ?? []).map((o) => o.trim()).filter((o) => o && !this.typed(o));
    const data = all.length > 0 && all.every((o) => DATA.test(o));
    const some = data ? [...all.slice(0, OF_SOME), '…'] : [];
    const of = all.length <= OF_MAX && all.every((o) => o.length <= NAME_MAX) ? all : some;
    this.add({ kind: 'chose', name, from: PageEar.name(at), at, each, of });
  }

  private push(kind: 'press' | 'right' | 'file', at: Touched): void {
    const { item, page } = at;
    const name = PageEar.name(at);
    const each =
      !!name &&
      kind !== 'file' &&
      (this.typed(name) ||
        name.length > NAME_MAX ||
        (!item?.button && (!PageMap.keeps(name) || TeachSteps.row(page, item))));
    this.add({ kind, name, from: '', at, each });
  }

  private add(one: {
    kind: Did['kind'];
    name: string;
    from: string;
    at: Touched;
    each?: boolean;
    of?: readonly string[];
  }): void {
    const { kind, name, from, at, each = false, of = [] } = one;
    const { item, page } = at;
    const same = page && name && kind === 'press' ? findNamed(page, name, 'press') : [];
    // 여럿이어도 방금 나온 것이거나 종류가 다르면 가릴 수 있다 (page-reach.ts)
    const sole = (as = '') => {
      const [one, two] = page ? soleOf(page, same, this.was, as) : [];
      if (two || !one || !page) return false;
      const to = goesTo(page, one);
      return one.id === item?.id || (!!item && to !== '' && to === goesTo(page, item));
    };
    const word = item?.word ?? '';
    const many = same.length > 1 && !sole();
    const as = many && word && sole(word) ? word : '';
    if (['press', 'double', 'right', 'key'].includes(kind)) this.was = this.shown.page;
    this.proof.did(kind === 'press' ? name || null : null);
    // 누를 것이 아닌 글 · 빈 곳
    const blank = !item && (kind === 'press' || kind === 'right') && at.text.length > NAME_MAX;
    this.waste.did(kind === 'press', name);
    const plain = {
      kind,
      name,
      from,
      each,
      row: many && !each,
      as: each ? '' : as,
      id: item?.id ?? -1,
    };
    const mark = name || !item ? null : (page?.icons().find((i) => i.item === item)?.mark ?? null);
    const none = !item && !at.text && kind === 'press';
    this.did.push({ ...plain, mark, gone: false, blank: blank || none, of });
  }

  /** 이번에 쓴 글이 든 이름인가 */
  private typed(name: string): boolean {
    for (const [length, marks] of this.marks)
      for (let i = 0; i + length <= name.length; i++)
        if (marks.has(markOf(name.slice(i, i + length)))) return true;
    return false;
  }

  /** 표의 줄에 든 것 */
  private static row(page: PageSnap | null, item: PageItem | null): boolean {
    return !!item && !!page?.lines.some((l) => l.includes('|') && l.includes(`[${item.n}]`));
  }

  private named(list: readonly Did[]): Did[] {
    const named = list
      .filter((d) => !d.gone)
      .map((d) => {
        const label = d.mark && this.icons.find((l) => l.mark.all === d.mark?.all);
        return label ? { ...d, name: label.name } : d;
      });
    return TeachSteps.tidy(named);
  }

  /** 같은 칸에 다시 쓰거나 고른 것은 처음 자리에 마지막 것으로 */
  private static tidy(list: readonly Did[]): Did[] {
    const out: Did[] = [];
    for (const d of list) {
      const same = ['wrote', 'chose', 'file'].includes(d.kind) && d.id >= 0;
      const at = same ? out.findIndex((o) => o.kind === d.kind && o.id === d.id) : -1;
      if (at >= 0) out[at] = d;
      else out.push(d);
    }
    return out;
  }

  private static step(d: Did): RoutineStep {
    const name = d.name || UNREAD;
    const on = d.each ? EACH : name;
    switch (d.kind) {
      case 'wrote':
        return { type: name };
      case 'chose':
        return {
          ...{ press: d.name || EACH, from: d.from || UNREAD },
          ...(d.each ? { each: true } : {}),
          ...(d.of.length > 1 ? { of: d.of } : {}),
        };
      case 'key':
        return { key: d.name, why: d.from };
      case 'double':
        return { double: on };
      case 'right':
        return { right: on };
      case 'file':
        return { file: name };
      default:
        return {
          press: on,
          ...(d.as ? { as: d.as } : d.row ? { row: true } : {}),
          ...(d.each ? { each: true } : {}),
        };
    }
  }
}

/** 날짜 · 시각 · 금액은 일마다 다르다 */
const DATA = /\d{2,}|\d\s*[년월일시분원건명개:.,/]/;
