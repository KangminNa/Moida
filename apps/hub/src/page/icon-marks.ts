import { createHash } from 'node:crypto';
import type { IconLabel, IconMark } from '../label-book';
import type { SnapNodes } from './snap-nodes';

// 글이 없는 작은 누를 것(아이콘)의 자취와, 알려 준 이름을 지금 페이지에서 다시 찾기 (docs/허브.md 8n-2장).
// 똑같으면 그것이고, 사이트가 조금 바뀌었으면 이름표 · 누르면 가는 곳 · (그림 · 모양 이름 · 자리 가운데 둘)이 같은 하나를 찾는다.
// 여럿 가운데 어느 것인지 모르면 이름을 붙이지 않는다: 틀린 이름은 이름이 없는 것보다 나쁘다

/** 이보다 크면 아이콘이 아니다 (px) */
const ICON_MAX = 96;
/** 켜짐 · 고름처럼 수시로 바뀌는 모양 이름 */
const STATE =
  /^(is-|has-)?(active|on|off|over|hover|hovered|focus|focused|selected|current|open|opened|closed|new|disabled|show|shown|hide|hidden|checked|pressed|animate\S*)$/i;
/** 열 때마다 새로 붙는 이름표 */
const FLEETING = /\d{3,}|^(:|radix|react|ember|ext-gen|mui|headlessui|el-id)/i;
const NOWHERE = /^(#.*|javascript:\s*(void\(0\)|void 0)?;?|)$/i;
/** 틀이 스스로 붙이는 속성 */
const MACHINE = /^data-(v-|react|astro|svelte|emotion|state|focus|headlessui|radix)/;
const SHAPES = ['d', 'points', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'href', 'xlink:href'];
const PARTS_MAX = 40;

export class IconMarks {
  constructor(private readonly n: SnapNodes) {}

  /** 아이콘인가: 보이는 글이 없고 작다 */
  icon(i: number): boolean {
    const { n } = this;
    const [, , w = 0, h = 0] = n.box(i);
    return w <= ICON_MAX && h <= ICON_MAX && n.reachable(i) && n.text(i) === '';
  }

  mark(i: number): IconMark {
    const { n } = this;
    const tag = n.tag(i);
    const own = n.attr(i, 'id');
    const id = FLEETING.test(own) ? '' : own;
    const cls = this.classes(i);
    const link = this.link(i);
    const art = this.art(i);
    const place = this.place(i);
    return {
      tag,
      all: IconMarks.print([tag, id, link, art, cls, place]),
      id: IconMarks.print([id]),
      link: IconMarks.print([link]),
      art: IconMarks.print([art]),
      cls: IconMarks.print([cls]),
      place: IconMarks.print([place]),
    };
  }

  /** 지금 문서에서 이름을 아는 것들. 앞의 것이 먼저다 */
  names(labels: readonly IconLabel[]): ReadonlyMap<number, IconLabel> {
    const out = new Map<number, IconLabel>();
    if (labels.length === 0) return out;
    const all = this.n.all().filter((i) => this.icon(i));
    const marks = all.map((i) => [i, this.mark(i)] as const);
    for (const label of labels)
      for (const i of IconMarks.find(label.mark, marks)) if (!out.has(i)) out.set(i, label);
    return out;
  }

  static find(want: IconMark, marks: readonly (readonly [number, IconMark])[]): number[] {
    const same = marks.filter(([, m]) => m.all === want.all);
    if (same.length > 0) return same.map(([i]) => i);
    const kin = marks.filter(([, m]) => m.tag === want.tag);
    for (const key of ['id', 'link'] as const) {
      const hits = kin.filter(([, m]) => want[key] !== '' && m[key] === want[key]);
      if (hits.length === 1) return hits.map(([i]) => i);
    }
    const parts = (['art', 'cls', 'place'] as const).filter((k) => want[k] !== '');
    const score = (m: IconMark) => parts.filter((k) => m[k] === want[k]).length;
    // 목록의 줄마다 있는 아이콘: 가는 곳만 줄마다 다르다
    const full = kin.filter(([, m]) => parts.length === 3 && score(m) === 3);
    if (full.length > 0) return full.map(([i]) => i);
    const near = kin.filter(([, m]) => score(m) >= 2);
    return near.length === 1 ? near.map(([i]) => i) : [];
  }

  private link(i: number): string {
    const { n } = this;
    const href = n.attr(i, 'href').trim();
    const data = n
      .attrs(i)
      .filter(([key]) => /^data-/.test(key) && !MACHINE.test(key))
      .map(([key, value]) => `${key}=${value}`)
      .sort();
    const said = ['onclick', 'name', 'aria-label', 'title'].map((key) => n.attr(i, key));
    return [NOWHERE.test(href) ? '' : href, ...said, ...data].filter(Boolean).join('\n');
  }

  /** 그림: 자기와 안에 든 것의 그림 주소 · 선 · 모양 이름 · 배경 */
  private art(i: number): string {
    const { n } = this;
    const out: string[] = [];
    const walk = (k: number, inside: boolean): void => {
      if (out.length >= PARTS_MAX || n.isText(k)) return;
      const src = n.attr(k, 'src');
      if (src) out.push(IconMarks.file(src));
      const style = /background[^;]*/i.exec(n.attr(k, 'style'))?.[0];
      if (style) out.push(style);
      for (const key of n.inSvg(k) ? SHAPES : []) {
        const value = n.attr(k, key);
        if (value) out.push(`${key}=${value}`);
      }
      const cls = inside ? this.classes(k) : '';
      if (cls) out.push(cls);
      for (const x of n.kids(k)) walk(x, true);
    };
    walk(i, false);
    return out.join('\n');
  }

  private classes(i: number): string {
    return this.n
      .attr(i, 'class')
      .split(/\s+/)
      .filter((c) => c && !STATE.test(c))
      .sort()
      .join(' ');
  }

  /** 어느 묶음의 몇 번째인가 */
  private place(i: number): string {
    const { n } = this;
    const out: string[] = [];
    let at = i;
    for (let up = n.parent(at); up >= 0 && out.length < 3; up = n.parent(at)) {
      const row = n.kids(up).filter((k) => !n.isText(k));
      const id = n.attr(up, 'id');
      const name = `${n.tag(up)}#${FLEETING.test(id) ? '' : id}.${this.classes(up)}`;
      // 목록의 줄이 몇 번째인지는 보지 않는다
      out.push(out.length === 0 ? `${name}[${row.indexOf(at)}]` : name);
      at = up;
    }
    return out.join(' < ');
  }

  /** 그림 파일: 붙는 판 번호는 뗀다. 글로 든 그림은 그대로 */
  private static file(src: string): string {
    return src.startsWith('data:') ? src : src.replace(/[?#].*$/, '');
  }

  private static print(parts: readonly string[]): string {
    if (parts.every((p) => p === '')) return '';
    return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);
  }
}
