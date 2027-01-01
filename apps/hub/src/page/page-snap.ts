import type { IconLabel, IconMark } from '../label-book';
import { IconMarks } from './icon-marks';
import type { AxNode, ItemKind, PageItem, PagePart, SnapDocument } from './page-shapes';
import { type PageTrait, traitOf } from './page-trait';
import { SnapNodes } from './snap-nodes';

// 페이지를 위에서 아래로 읽은 글로 (docs/허브.md 8n장). 누르거나 쓸 수 있는 것에 [번호]를 붙인다. 화면 밖의 것도 든다.
// 접근성 역할만으로는 부족하다: div에 손 모양 커서만 준 단추, 부모가 누름을 받는 목록의 줄에도 번호를 붙인다

const ROLE: Readonly<Record<string, string>> = {
  button: '단추',
  link: '링크',
  textbox: '칸',
  searchbox: '칸',
  combobox: '고르기',
  checkbox: '체크',
  radio: '라디오',
  switch: '스위치',
  menuitem: '메뉴',
  tab: '탭',
  option: '고를 것',
  gridcell: '칸자리',
};
const NAME_MAX = 120;
const VALUE_MAX = 300;
const OPTIONS_MAX = 30;
/** 안에 따로 누를 것이 든 줄에서 찾아 들어가는 것 */
const CONTROLS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA']);

/** 요소마다 붙인 번호. 같은 요소는 다시 읽어도 같은 번호다 */
export class PageNumbers {
  private readonly of = new Map<string, number>();
  private next = 1;

  number(frame: string, id: number): number {
    const key = `${frame}:${id}`;
    const n = this.of.get(key) ?? this.next++;
    this.of.set(key, n);
    return n;
  }

  /** 다른 페이지로 갔다. 번호는 이어 세어 앞 페이지의 번호가 다른 것을 가리키지 않는다 */
  clear(): void {
    this.of.clear();
  }
}

export class PageSnap {
  readonly lines: string[] = [];
  readonly items = new Map<number, PageItem>();
  /** 지금 페이지의 주소 */
  readonly url: string = '';
  /** 맨 위 문서 */
  readonly root: { readonly id: number; readonly frame: string } = { id: -1, frame: '' };
  /** 비밀번호 · 카드 · 인증 번호 칸에 커서가 있다: 키를 치지 않는다 */
  guarded = false;
  /** 그림으로 그린 큰 화면들 */
  readonly boards: number[] = [];
  /** 커서가 있는 요소들 */
  private readonly cursors = new Set<number>();
  /** 보이는 글 → 그 글이 든 요소들 */
  private readonly texts = new Map<string, PageItem[]>();
  private readonly parents = new Map<number, number>();
  /** 라벨 요소 → 라벨이 가리키는 칸 */
  private readonly labels = new Map<number, number>();
  /** 알려 주거나 짐작한 이름 (요소의 번호 → 이름) */
  private readonly taught = new Map<number, IconLabel>();
  private readonly nodes: { n: SnapNodes; i: number; item: PageItem }[] = [];
  private cur: string[] = [];

  constructor(
    /** 맨 위 페이지와, 따로 붙어 읽은 틀들 */
    private readonly parts: readonly PagePart[],
    private readonly numbers: PageNumbers,
    /** 이 사이트에서 사람이 알려 준 아이콘 이름 */
    private readonly known: readonly IconLabel[] = [],
    private readonly within: (url: string) => boolean = () => true,
  ) {
    const [top] = parts;
    const doc = top?.snap.documents[0];
    if (top && doc) {
      this.root = {
        id: doc.nodes.backendNodeId[0] ?? -1,
        frame: top.snap.strings[doc.frameId] ?? '',
      };
      this.url = top.snap.strings[doc.documentURL] ?? '';
      this.document(doc, top, false);
    }
    this.flush();
  }

  /** 글이 똑같은 자리들 (번호가 없는 것을 누를 때) */
  named(text: string): readonly PageItem[] {
    const said = text.replace(/\s+/g, ' ').trim();
    const taught = [...this.items.values()].filter((item) => item.taught === said);
    return this.texts.get(said) ?? taught;
  }

  /** 누르는 것에 커서가 있는가: Enter나 띄어쓰기를 치면 눌린다 */
  held(): boolean {
    return [...this.items.values()].some(
      (item) =>
        item.kind === 'press' &&
        this.cursors.has(item.id) &&
        !this.boards.some((board) => this.covers(item.id, board)),
    );
  }

  /** 요소 하나를 지금 페이지에서 다시 찾는다 */
  where(id: number): PageItem | undefined {
    const all = [...this.items.values(), ...[...this.texts.values()].flat()];
    return all.find((item) => item.id === id);
  }

  /** hit이 target이거나 그 안이거나, 그 칸의 라벨 안인가 */
  covers(target: number, hit: number): boolean {
    for (let id: number | undefined = hit; id !== undefined; id = this.parents.get(id))
      if (id === target || this.labels.get(id) === target) return true;
    return false;
  }

  private document(doc: SnapDocument, part: PagePart, inCell: boolean): void {
    const n = new SnapNodes(doc, part);
    for (const [child, parent] of n.links()) this.parents.set(child, parent);
    for (const [label, input] of n.labels) this.labels.set(n.id(label), n.id(input));
    const marks = new IconMarks(n);
    for (const [i, name] of marks.names(this.known)) this.taught.set(n.id(i), name);
    for (const [text, at] of n.visible()) {
      const list = this.texts.get(text) ?? [];
      list.push(this.item(n, at, 'press', text, 0));
      this.texts.set(text, list);
    }
    for (const i of n.all().filter((k) => PageSnap.focused(n, k))) {
      this.cursors.add(n.id(i));
      this.guarded ||= n.secret(i, String(part.ax.get(n.id(i))?.name?.value ?? ''));
    }
    this.walk(n, n.root, inCell, new Set());
  }

  private static focused(n: SnapNodes, i: number): boolean {
    const all = n.part.ax.get(n.id(i))?.properties;
    return !!all?.some((p) => p.name === 'focused' && p.value?.value === true);
  }

  private walk(n: SnapNodes, i: number, inCell: boolean, listed: Set<number>): void {
    if (n.isText(i)) {
      if (n.shown(i)) this.cur.push(n.value(i).trim());
      return;
    }
    const tag = n.tag(i);
    if (tag === 'SCRIPT' || tag === 'STYLE' || n.hidden(i)) return;
    if (!n.shown(i) && !n.kids(i).length) return;
    const frame = n.content(i);
    if (tag === 'IFRAME' || tag === 'FRAME') {
      this.frame(n, i, frame, inCell);
      return;
    }
    const block = n.block(i);
    if (block && !inCell) this.flush();
    if (this.control(n, i, inCell, listed)) return;
    if (tag === 'CANVAS' && n.shown(i)) this.canvas(n, i);
    const cell = tag === 'TD' || tag === 'TH';
    const from = this.cur.length;
    for (const k of n.kids(i)) this.walk(n, k, inCell || cell, listed);
    if (cell && this.cur.length > from) this.cur.push('|');
    if (block && !inCell) this.flush();
  }

  /** 그림으로 그린 화면. 큰 것은 눌러서 커서를 둘 수 있게 번호를 붙인다 */
  private canvas(n: SnapNodes, i: number): void {
    if (n.board(i)) this.boards.push(n.id(i));
    const number = n.board(i) ? this.numbers.number(n.frame, n.id(i)) : 0;
    if (number) this.items.set(number, this.item(n, i, 'press', n.attr(i, 'aria-label'), number));
    this.cur.push(`${number ? `[${number}]` : ''}(그림: 글로 읽을 수 없음)`);
  }

  /** 페이지 안의 틀. 다른 사이트의 틀은 Chrome이 따로 두어 따로 붙어 읽은 것을 쓴다 */
  private frame(n: SnapNodes, i: number, at: number | null, inCell: boolean): void {
    const own = at === null ? this.parts.find((p) => p.owner === n.id(i)) : n.part;
    const doc = own?.snap.documents[at ?? 0];
    if (!n.shown(i) || n.small(i)) return;
    this.flush();
    if (own && doc && this.may(own.snap.strings[doc.documentURL] ?? ''))
      this.document(doc, own, inCell);
    else {
      this.cur.push('(다른 사이트의 틀: 읽을 수 없음)');
      // 읽지 않은 틀에 커서가 있으면 무슨 칸인지 모른다
      this.guarded ||= PageSnap.focused(n, i);
    }
    this.flush();
  }

  /** about:blank처럼 주소가 없는 틀은 품은 페이지의 것이다 */
  private may(url: string): boolean {
    return !/^https?:/.test(url) || this.within(url);
  }

  /** 누르거나 쓸 수 있는 것이면 줄에 적고 true */
  private control(n: SnapNodes, i: number, inCell: boolean, listed: Set<number>): boolean {
    const box = n.labels.get(i);
    const proxy = box !== undefined && !n.reachable(box) ? box : null;
    const a = n.part.ax.get(n.id(i));
    const role = typeof a?.role?.value === 'string' ? a.role.value : '';
    const kind = n.kind(i);
    const point = n.pointer(i);
    const inner = n.hasInner(i);
    const hit =
      proxy !== null ||
      role in ROLE ||
      kind !== 'press' ||
      point ||
      listed.has(i) ||
      n.draggable(i) ||
      (n.clickable(i) && !inner && n.tag(i) !== 'BODY');
    if (!hit || !n.reachable(i)) return false;
    const own = inner && point ? n.inline(i) : '';
    const given = String(a?.name?.value || own || n.text(i) || n.attr(i, 'placeholder'));
    const said = given || n.fixed(i, given);
    const label = this.taught.get(n.id(i));
    const taught = label?.name;
    const name = said || taught || '';
    const number = this.numbers.number(n.frame, n.id(i));
    const word = proxy !== null ? '체크' : PageSnap.word(kind, role);
    const item: PageItem = {
      word,
      ...this.item(n, i, kind, name.replace(/\s+/g, ' ').trim(), number),
      ...(taught ? { taught, ...(label?.guess ? { guess: label } : {}) } : {}),
    };
    this.items.set(item.n, item);
    this.nodes.push({ n, i, item });
    this.cur.push(
      `[${item.n}]${word} "${PageSnap.shown(item)}"${this.state(n, i, item, a, proxy)}`,
    );
    if (n.tag(i) === 'TR' || (n.block(i) && !inCell)) this.flush();
    if (inner) this.inside(n, i, inCell, listed, point);
    return true;
  }

  /** 누를 것 안의 것들: 줄이 여럿이면 그 줄마다, 아니면 안에 따로 있는 단추 · 칸만 */
  private inside(
    n: SnapNodes,
    i: number,
    inCell: boolean,
    listed: Set<number>,
    point: boolean,
  ): void {
    if (n.kind(i) === 'rich' || n.kind(i) === 'select') return;
    if (point && n.rows(i, listed)) {
      for (const k of n.kids(i)) this.walk(n, k, inCell, listed);
      return;
    }
    const deep = (k: number): void => {
      if (CONTROLS.has(n.tag(k))) this.walk(n, k, inCell, listed);
      else for (const x of n.kids(k)) deep(x);
    };
    for (const k of n.kids(i)) deep(k);
  }

  private state(
    n: SnapNodes,
    i: number,
    item: PageItem,
    a: AxNode | undefined,
    proxy: number | null,
  ): string {
    const of = (key: string) => a?.properties?.find((p) => p.name === key)?.value?.value;
    const on = proxy === null ? (of('checked') ?? of('pressed')) : n.checked(proxy);
    const out: string[] = [];
    if (item.secret) out.push(' 비밀 칸(사람이 넣음)');
    else if (n.held(i)) out.push(` 값="${PageSnap.cut(n.fixed(i, item.name), VALUE_MAX)}"`);
    else if (item.kind === 'select')
      out.push(` 값="${n.picked(i)}" 고를 것: ${PageSnap.list(item)}`);
    else if (item.kind !== 'press' && item.kind !== 'file')
      out.push(` 값="${PageSnap.cut(n.typed(i), VALUE_MAX)}"`);
    if (on !== undefined && item.kind === 'press')
      out.push(String(on) === 'true' ? ' 켜짐' : ' 꺼짐');
    if (of('selected') === true) out.push(' 고름');
    if (of('expanded') === true) out.push(' 펼침');
    if (of('disabled') === true) out.push(' 못 누름');
    if (n.draggable(i)) out.push(' 끌 수 있음');
    return out.join('');
  }

  private item(
    n: SnapNodes,
    i: number,
    kind: ItemKind,
    name: string,
    /** 붙일 번호. 글로만 찾는 자리는 0 */
    at: number,
  ): PageItem {
    const id = n.id(i);
    return {
      n: at,
      id,
      kind,
      name: PageSnap.cut(name, NAME_MAX),
      text: PageSnap.cut(n.text(i), NAME_MAX),
      secret: n.secret(i, name),
      search: n.searches(i, name),
      button: n.button(i),
      filled: kind !== 'press' && n.typed(i) !== '',
      plain: n.held(i) || n.board(i),
      options: kind === 'select' ? n.options(i) : [],
      frame: n.frame,
      url: n.url,
    };
  }

  private flush(): void {
    const line = this.cur.join(' ').replace(/\s+/g, ' ').trim();
    if (line) this.lines.push(line);
    this.cur = [];
  }

  /** 알려 준 이름은 그렇다고 적는다: 화면의 글이 아니다 */
  private static shown({ name, taught, guess }: PageItem): string {
    if (!taught) return name;
    if (guess) return `${taught} (짐작${guess.guess?.sure ? '' : ', 확실하지 않음'})`;
    return name === taught ? `${name} (알려 준 이름)` : `${name} (알려 준 이름: ${taught})`;
  }

  /** 메뉴를 알아볼 때 보는 것: 어디에 있고 어디로 가는가 (page-trait.ts) */
  trait(item: PageItem): PageTrait | null {
    const at = this.nodes.find((one) => one.item === item);
    return at ? traitOf(at.n, at.i) : null;
  }

  /** 누를 것 가운데 아이콘들 (이름을 알려 줄 때) */
  icons(): readonly { readonly item: PageItem; readonly mark: IconMark }[] {
    return this.nodes.flatMap(({ n, i, item }) => {
      const marks = new IconMarks(n);
      return item.kind === 'press' && marks.icon(i) ? [{ item, mark: marks.mark(i) }] : [];
    });
  }

  private static word(kind: ItemKind, role: string): string {
    if (kind === 'select') return '고르기';
    if (kind === 'rich') return '편집기';
    if (kind === 'file') return '파일 고르기';
    return ROLE[role] ?? (kind === 'press' ? '줄' : '칸');
  }

  private static list(item: PageItem): string {
    const more = item.options.length - OPTIONS_MAX;
    const some = item.options.slice(0, OPTIONS_MAX).join(' · ');
    return more > 0 ? `${some} … 외 ${more}개` : some;
  }

  private static cut(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max)}…` : text;
  }
}
