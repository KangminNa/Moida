import type { ItemKind, PagePart, SnapDocument } from './page-shapes';

// 문서 하나의 요소들을 번호로 묻는 자리 (page-snap.ts가 쓴다)

const BLOCK = new Set(
  'DIV P LI TR H1 H2 H3 H4 H5 H6 SECTION MAIN HEADER FOOTER NAV ASIDE UL OL TABLE FORM ARTICLE FIELDSET DL DT DD PRE BLOCKQUOTE'.split(
    ' ',
  ),
);
/** 값을 통째로 넣어야 하는 칸: 글자를 치면 언어 · 모양에 따라 다르게 들어간다 */
const SET = new Set(['date', 'time', 'month', 'week', 'datetime-local', 'color', 'range']);
const PRESS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image']);
const SECRET_FILL = /^(current-password|new-password|one-time-code|cc-)/;
const SECRET_NAME =
  /비밀번호|패스워드|인증\s*번호|보안\s*(번호|코드)|카드\s*번호|주민\s*(등록)?\s*번호|\b(password|passcode|otp|cvc|cvv|card number|security code)\b/i;
/** 표의 이름 상자에 치는 것도 칸을 찾는 것이다 */
const SEARCH_NAME = /검색|찾기|\bsearch\b|^이름 상자|^name box/i;
/** 이보다 작은 틀 · 칸은 보이지 않는 것 (px) */
const TINY = 4;
/** 이보다 큰 그림은 단추가 아니라 표 · 지도처럼 일하는 화면이다 (px) */
const BOARD = { w: 300, h: 150 };

export class SnapNodes {
  readonly frame: string;
  readonly url: string;
  readonly root: number;
  /** 라벨 → 그 라벨이 가리키는 체크 · 라디오 · 칸 */
  readonly labels: ReadonlyMap<number, number>;
  private readonly s: readonly string[];
  private readonly children: number[][];
  private readonly layout = new Map<number, number>();
  private readonly click: ReadonlySet<number>;
  private readonly checks: ReadonlySet<number>;
  private readonly chosen: ReadonlySet<number>;
  private readonly values = new Map<number, number>();
  private readonly contents = new Map<number, number>();

  constructor(
    private readonly doc: SnapDocument,
    /** 이 문서가 든 덩이 */
    readonly part: PagePart,
  ) {
    this.s = part.snap.strings;
    const { nodes, layout } = doc;
    this.frame = this.str(doc.frameId);
    this.url = this.str(doc.documentURL);
    this.root = nodes.parentIndex.indexOf(-1);
    this.children = nodes.nodeName.map(() => []);
    nodes.parentIndex.forEach((p, i) => {
      if (p >= 0) this.children[p]?.push(i);
    });
    layout.nodeIndex.forEach((node, i) => {
      if (!this.layout.has(node)) this.layout.set(node, i);
    });
    this.click = new Set(nodes.isClickable?.index);
    this.checks = new Set(nodes.inputChecked?.index);
    this.chosen = new Set(nodes.optionSelected?.index);
    for (const rare of [nodes.inputValue, nodes.textValue])
      for (const [i, node] of rare?.index.entries() ?? [])
        this.values.set(node, rare?.value[i] ?? -1);
    const inner = nodes.contentDocumentIndex;
    for (const [i, node] of inner?.index.entries() ?? [])
      this.contents.set(node, inner?.value[i] ?? -1);
    this.labels = this.labelled();
  }

  id(i: number): number {
    return this.doc.nodes.backendNodeId[i] ?? -1;
  }

  /** 문서의 모든 요소와 글의 번호 */
  all(): readonly number[] {
    return [...this.children.keys()];
  }

  parent(i: number): number {
    return this.doc.nodes.parentIndex[i] ?? -1;
  }

  attrs(i: number): readonly (readonly [string, string])[] {
    const list = this.doc.nodes.attributes[i] ?? [];
    return list.flatMap((key, at) =>
      at % 2 === 0 ? [[this.str(key), this.str(list[at + 1])] as const] : [],
    );
  }

  inSvg(i: number): boolean {
    for (let at = i; at >= 0; at = this.parent(at)) if (this.tag(at) === 'SVG') return true;
    return false;
  }

  /** 문서에서의 자리와 크기 [x, y, w, h] */
  box(i: number): readonly number[] {
    return this.doc.layout.bounds[this.layout.get(i) ?? -1] ?? [];
  }

  tag(i: number): string {
    return this.str(this.doc.nodes.nodeName[i]).toUpperCase();
  }

  kids(i: number): readonly number[] {
    return this.children[i] ?? [];
  }

  value(i: number): string {
    return this.str(this.doc.nodes.nodeValue[i]);
  }

  isText(i: number): boolean {
    return this.doc.nodes.nodeType[i] === 3;
  }

  block(i: number): boolean {
    return BLOCK.has(this.tag(i));
  }

  /** 자리를 차지하는가 (display: none이 아닌가) */
  shown(i: number): boolean {
    return this.layout.has(i);
  }

  hidden(i: number): boolean {
    return this.style(i, 1) === 'hidden';
  }

  small(i: number): boolean {
    const [, , w = 0, h = 0] = this.box(i);
    return w < TINY || h < TINY;
  }

  /** 눌러서 닿을 수 있는가 */
  reachable(i: number): boolean {
    const [, , w = 0, h = 0] = this.box(i);
    return this.shown(i) && !this.hidden(i) && w > 1 && h > 1;
  }

  /** 손 모양 커서가 여기서 시작하는가 (안의 것은 물려받는다) */
  pointer(i: number): boolean {
    const up = this.doc.nodes.parentIndex[i] ?? -1;
    return this.style(i, 0) === 'pointer' && this.style(up, 0) !== 'pointer';
  }

  clickable(i: number): boolean {
    return this.click.has(i);
  }

  draggable(i: number): boolean {
    return this.attr(i, 'draggable').toLowerCase() === 'true';
  }

  checked(i: number): boolean {
    return this.checks.has(i);
  }

  hasInner(i: number): boolean {
    return this.kids(i).some((k) => this.doc.nodes.nodeType[k] === 1);
  }

  content(i: number): number | null {
    return this.contents.get(i) ?? null;
  }

  attr(i: number, key: string): string {
    return this.find(i, key) ?? '';
  }

  kind(i: number): ItemKind {
    const tag = this.tag(i);
    if (tag === 'SELECT') return 'select';
    if (this.locked(i)) return 'press';
    if (tag === 'TEXTAREA') return 'text';
    if (tag === 'INPUT') {
      const type = this.attr(i, 'type').toLowerCase();
      if (type === 'file') return 'file';
      if (PRESS.has(type)) return 'press';
      return SET.has(type) ? 'set' : 'text';
    }
    const rich = this.find(i, 'contenteditable');
    return rich !== null && rich.toLowerCase() !== 'false' ? 'rich' : 'press';
  }

  secret(i: number, name: string): boolean {
    return ['text', 'set'].includes(this.kind(i)) && this.guarded(i, name);
  }

  /** 고칠 수 없는 칸의 값. 비밀 칸이면 없는 것으로 */
  fixed(i: number, name: string): string {
    return this.held(i) && !this.guarded(i, name) ? this.typed(i) : '';
  }

  /** 글을 칠 수는 없고 누르면 고르는 창이 열리는 칸 */
  held(i: number): boolean {
    const type = this.attr(i, 'type').toLowerCase();
    return this.tag(i) === 'INPUT' && this.locked(i) && !PRESS.has(type) && type !== 'file';
  }

  /** 표 · 지도처럼 그림으로 그린 큰 화면 */
  board(i: number): boolean {
    const [, , w = 0, h = 0] = this.box(i);
    return this.tag(i) === 'CANVAS' && w >= BOARD.w && h >= BOARD.h && this.reachable(i);
  }

  private guarded(i: number, name: string): boolean {
    const type = this.attr(i, 'type').toLowerCase();
    const said = [name, this.attr(i, 'name'), this.attr(i, 'placeholder')];
    return (
      type === 'password' ||
      SECRET_FILL.test(this.attr(i, 'autocomplete').toLowerCase()) ||
      said.some((x) => SECRET_NAME.test(x))
    );
  }

  /** 찾는 칸인가: 한 줄이고 종류 · 역할 · 이름이 검색이다 */
  searches(i: number, name: string): boolean {
    if (this.kind(i) !== 'text') return false;
    if (this.attr(i, 'type').toLowerCase() === 'search') return true;
    if (/^searchbox$/i.test(this.attr(i, 'role'))) return true;
    return [name, this.attr(i, 'placeholder')].some((x) => SEARCH_NAME.test(x));
  }

  button(i: number): boolean {
    const role = this.attr(i, 'role').toLowerCase();
    return this.tag(i) === 'BUTTON' || this.tag(i) === 'INPUT' || role === 'button';
  }

  /** 칸에 든 글 */
  typed(i: number): string {
    return this.tag(i) === 'INPUT' || this.tag(i) === 'TEXTAREA'
      ? this.str(this.values.get(i))
      : this.text(i);
  }

  text(i: number): string {
    if (this.isText(i)) return this.shown(i) ? this.value(i) : '';
    return SnapNodes.tidy(
      this.kids(i)
        .map((k) => this.text(k))
        .join(' '),
    );
  }

  /** 줄을 바꾸지 않는 안쪽 글만 (큰 묶음의 이름) */
  inline(i: number): string {
    const some = this.kids(i).filter((k) => !this.block(k));
    return SnapNodes.tidy(some.map((k) => this.text(k)).join(' '));
  }

  options(i: number): string[] {
    return this.choices(i).map((k) => this.label(k));
  }

  picked(i: number): string {
    return this.choices(i)
      .filter((k) => this.chosen.has(k))
      .map((k) => this.label(k))
      .join(' · ');
  }

  /** 글뿐인 줄이 나란히 여럿이면 그 줄들을 누를 것으로 표시한다 (부모가 누름을 받는 목록) */
  rows(i: number, listed: Set<number>): boolean {
    const own = this.kids(i).filter((k) => this.leaf(k));
    if (own.length > 1) {
      for (const k of own) listed.add(k);
      return true;
    }
    return this.kids(i)
      .map((k) => this.rows(k, listed))
      .some(Boolean);
  }

  /** 보이는 글과 그 글이 든 요소 */
  *visible(): Iterable<readonly [string, number]> {
    for (const [i, up] of this.doc.nodes.parentIndex.entries()) {
      if (up < 0 || !this.isText(i) || !this.shown(i)) continue;
      const text = SnapNodes.tidy(this.value(i));
      if (text) yield [text, up];
    }
  }

  *links(): Iterable<readonly [number, number]> {
    for (const [i, up] of this.doc.nodes.parentIndex.entries())
      if (up >= 0) yield [this.id(i), this.id(up)];
  }

  private leaf(i: number): boolean {
    return this.block(i) && this.shown(i) && !this.hasInner(i) && this.text(i) !== '';
  }

  private locked(i: number): boolean {
    return this.find(i, 'readonly') !== null || this.find(i, 'disabled') !== null;
  }

  private labelled(): Map<number, number> {
    const byId = new Map<string, number>();
    const inputs: number[] = [];
    for (const i of this.children.keys()) {
      if (this.tag(i) !== 'INPUT') continue;
      inputs.push(i);
      const id = this.attr(i, 'id');
      if (id) byId.set(id, i);
    }
    const out = new Map<number, number>();
    for (const i of this.children.keys()) {
      if (this.tag(i) !== 'LABEL') continue;
      const to = byId.get(this.attr(i, 'for'));
      if (to !== undefined) out.set(i, to);
    }
    for (const i of inputs)
      for (let up = this.doc.nodes.parentIndex[i] ?? -1; up >= 0; ) {
        if (this.tag(up) === 'LABEL' && !out.has(up)) out.set(up, i);
        up = this.doc.nodes.parentIndex[up] ?? -1;
      }
    return out;
  }

  private choices(i: number): number[] {
    return this.kids(i).flatMap((k) => (this.tag(k) === 'OPTION' ? [k] : this.choices(k)));
  }

  /** option은 자리를 차지하지 않아 글을 바로 읽는다 */
  private label(option: number): string {
    const text = this.kids(option)
      .filter((k) => this.isText(k))
      .map((k) => this.value(k));
    return SnapNodes.tidy(this.attr(option, 'label') || text.join(' '));
  }

  /** 함께 받은 모양: 0 커서 · 1 visibility */
  private style(i: number, at: number): string {
    return this.str(this.doc.layout.styles[this.layout.get(i) ?? -1]?.[at]);
  }

  private find(i: number, key: string): string | null {
    const list = this.doc.nodes.attributes[i] ?? [];
    for (let at = 0; at < list.length; at += 2)
      if (this.str(list[at]) === key) return this.str(list[at + 1]);
    return null;
  }

  private str(at: number | undefined): string {
    return at === undefined ? '' : (this.s[at] ?? '');
  }

  private static tidy(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }
}
