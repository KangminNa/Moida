import type { PageView } from './page-view';

// 헛누른 것 가리기 (docs/허브.md 8n-7장). 처음 해낸 차례에는 잘못 들어간 메뉴가 섞여 있다. 마지막에서 거꾸로 보며
// 눌러서 나온 것을 뒤에서 아무도 쓰지 않은 누르기를 고른다. 쓰기와 고르기는 빼지 않고, 확실하지 않으면 하나도 빼지 않는다

type Names = ReadonlySet<string>;
/** 누를 것과 칸의 이름 앞에. 같은 글이 화면의 제목에도 나온다 */
const ITEM = '@';

interface Step {
  readonly press: boolean;
  readonly name: string;
  /** 눌러서 새로 나온 것 · 그 뒤에 보이던 것 */
  opened: Names;
  seen: Names;
}

export class PageWaste {
  private readonly steps: Step[] = [];
  private began: Names = new Set();
  private was: Names = new Set();
  /** 마지막으로 누르기 앞에 보이던 것 */
  private last: Names = new Set();
  private open = false;

  constructor(private readonly view: Pick<PageView, 'page' | 'lines'>) {}

  start(): void {
    this.began = this.names();
    this.was = this.began;
  }

  /** 누르기 바로 앞 */
  before(): void {
    this.look();
    this.last = this.names();
  }

  did(press: boolean, name: string): void {
    this.steps.push({ press, name, opened: new Set(), seen: new Set() });
    this.open = press;
  }

  /** 누른 뒤 멈춘 페이지 */
  look(): void {
    const step = this.steps.at(-1);
    if (!this.open || !step) return;
    this.open = false;
    step.seen = this.names();
    step.opened = new Set([...step.seen].filter((n) => !this.was.has(n)));
    this.was = step.seen;
  }

  get count(): number {
    return this.steps.length;
  }

  /** 그 누르기 뒤에 새로 나온 것이 있다 */
  opened(at: number): boolean {
    return (this.steps[at]?.opened.size ?? 0) > 0;
  }

  /** 그 누르기로 이것이 나왔다 */
  opens(at: number, name: string): boolean {
    const step = this.steps[at];
    if (!name || !step?.press) return false;
    const lines = () => [...step.opened].some((o) => !o.startsWith(ITEM) && o.includes(name));
    return step.opened.has(ITEM + name) || (!step.seen.has(ITEM + name) && lines());
  }

  /** 이번 일에서 이것을 누르니 그것이 나왔다. 지금도 누를 수 있을 때만 */
  opener(name: string): string | null {
    const now = this.names();
    const from = this.steps.findLast((s) => s.press && s.opened.has(ITEM + name));
    return from && now.has(ITEM + from.name) ? from.name : null;
  }

  /** 빼도 되는 자리 */
  list(): ReadonlySet<number> {
    const out = new Set<number>();
    const need = new Set<string>();
    const met = new Set<string>();
    const all = new Set([...this.began, ...this.steps.flatMap((s) => [...s.opened])]);
    const end = this.steps.length - 1;
    for (let i = end; i >= 0; i--) {
      const s = this.steps[i];
      if (!s) continue;
      const used = [...need].filter((n) => PageWaste.has(s.opened, n, all));
      for (const n of used) met.add(n);
      // 나온 뒤로 끝까지 보이면 지금 화면의 일부다. 사라졌다가 다시 나온 것은 아니다
      const later = this.steps.slice(i + 1, end).filter((x) => x.press);
      const stays = [...s.opened].some(
        (o) => this.last.has(o) && later.every((x) => x.seen.has(o)),
      );
      if (i < end && s.press && s.opened.size > 0 && used.length === 0 && !stays) {
        out.add(i);
        continue;
      }
      for (const n of s.opened) if (n.startsWith(ITEM)) need.delete(n.slice(ITEM.length));
      need.add(s.name);
    }
    // 어디서 나왔는지 모르는 것이 하나라도 있으면 줄이지 않는다
    const lost = [...need].some((n) => !met.has(n) && ![...this.began].some((o) => o.includes(n)));
    return lost ? new Set() : out;
  }

  /** 똑같은 이름이 나온 적이 있으면 그것만 본다. 없으면(줄 안의 글) 그 글을 품은 것까지 */
  private static has(opened: Names, name: string, all: Names): boolean {
    const item = ITEM + name;
    return all.has(item) ? opened.has(item) : [...opened].some((o) => o.includes(name));
  }

  private names(): Names {
    const items = [...(this.view.page?.items.values() ?? [])];
    const names = items
      .flatMap((i) => [i.name, i.text, i.taught ?? ''])
      .filter(Boolean)
      .map((n) => ITEM + n);
    // 번호와 값이 바뀌어도 같은 줄이다
    const lines = this.view.lines.map((l) =>
      l
        .replace(/\[\d+\]/g, '[#]')
        .replace(/ 값="[^"]*"/g, '')
        .trim(),
    );
    return new Set([...names, ...lines].filter(Boolean));
  }
}
