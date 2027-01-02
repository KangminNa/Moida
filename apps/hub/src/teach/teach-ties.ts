import { callName } from '../page/page-find';
import type { PageSnap } from '../page/page-snap';
import type { Proof } from '../routine-book';
import type { Shown } from './teach-ear';

// 이어서 해 준 것을 정답지에 끼울 때 보는 것 (docs/허브.md 8r-3장): 꼭 해야 했나 · 무엇이 나오게 했나 · 그때 어떤 양식이었나.
// 페이지의 글은 견주는 데만 쓰고 이 앱의 메모리에만 둔다

export interface TeachTie {
  /** 꼭 채워야 하는 칸이거나 페이지가 이름을 대며 달라고 했다 */
  readonly must: boolean;
  /** 이것을 나오게 한 앞의 누르기 */
  readonly from: number | null;
  /** 이것을 하기 전에 이미 나와 있던 결과 글 */
  readonly over: Proof | null;
  /** 그때 보이던 칸들의 이름 */
  readonly fields: ReadonlySet<string>;
}

/** 무엇을 채우거나 고르라는 말 ("근무지를 골라 주세요") */
const ASKS = /주세요|하세요|하십시오|필수|required|please|must|choose|select/i;
const ASKS_MAX = 60;

export class TeachTies {
  /** 시작할 때 보이던 칸들의 이름 */
  first: ReadonlySet<string> = new Set();
  private readonly asks = new Set<string>();
  private readonly seen: Pick<TeachTie, 'over' | 'fields'>[] = [];

  start({ page, lines }: Shown): void {
    this.first = TeachTies.fields(page);
    this.look(lines);
  }

  look(lines: readonly string[]): void {
    for (const line of lines)
      if (this.asks.size < ASKS_MAX && ASKS.test(line) && !/\[\d+\]/.test(line))
        this.asks.add(line);
  }

  /** 하나를 하기 바로 앞 */
  did(page: PageSnap | null, over: Proof | null): void {
    this.seen.push({ over, fields: TeachTies.fields(page) });
  }

  /** at번째로 한 것. marked는 필수 표시가 있었다 */
  of(at: number, name: string, marked: boolean, from: number | null): TeachTie {
    const asked = name.length > 1 && [...this.asks].some((l) => l.includes(name));
    const { over = null, fields = new Set<string>() } = this.seen[at] ?? {};
    return { must: marked || asked || /\*|필수/.test(name), from, over, fields };
  }

  private static fields(page: PageSnap | null): ReadonlySet<string> {
    const items = [...(page?.items.values() ?? [])].filter((i) => i.kind !== 'press');
    return new Set(items.map((i) => callName(page, i).trim()).filter(Boolean));
  }
}
