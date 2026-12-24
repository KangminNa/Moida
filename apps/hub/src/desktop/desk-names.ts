import { HandError } from '../hands';
import type { DeskClient } from './desk-client';
import { NODES } from './desk-target';
import { type DeskNode, DeskTree } from './desk-tree';
import type { DeskWindow } from './desk-watch';

// 이름으로 누를 곳 하나 찾기 (D1c-2 2026-12-24, docs/허브.md 5m장). 모델 없이 누르므로 이름이 똑같은 것만 본다:
// 일부만 같은 것을 고르면 "저장"이 "저장하지 않음"이 된다. 여럿이면 줄의 글로 가리고, 그래도 여럿이면 누르지 않는다

/** 화면이 늦게 그려질 때 기다리는 만큼 (400ms × 10). 불러오는 중이라고 적혀 있으면 더 기다린다 (× 50) */
const WAIT = { tries: 10, loading: 50, ms: 400 };
const LOADING = /불러오는 중|로딩|읽는 중|처리 중|저장 중|잠시만|\bloading\b|please wait/i;

/** 누르는 것이 아니라 읽는 것: 같은 이름의 단추나 칸이 있으면 뺀다 */
const READ_ONLY = new Set([
  'text',
  'heading',
  'group',
  'window',
  'document',
  'image',
  'pane',
  'custom',
  'list',
  'table',
  'grid',
  'tooltip',
  'titlebar',
]);

export class DeskNames {
  constructor(
    private readonly desk: DeskClient,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 그 이름의 요소가 하나로 나올 때까지 기다린다. 없으면 not_found, 여럿이면 ambiguous */
  async find(
    w: DeskWindow,
    name: string,
    row: string | null,
    signal: AbortSignal,
  ): Promise<DeskNode> {
    for (let t = 1; ; t++) {
      const tree = new DeskTree();
      tree.take(await this.desk.call('tree', { window: w.window, max: NODES }, signal));
      const found = DeskNames.pick(tree.all, name, row);
      const [only] = found;
      // 하나뿐이어도 그 줄이 보여야 누른다: 목록 밖에 있으면 남은 하나는 다른 줄의 것이다
      const seen =
        !row || tree.all.some((n) => DeskNames.plain(n.name).includes(DeskNames.plain(row)));
      if (only && found.length === 1 && only.enabled && seen) return only;
      const tries = DeskNames.loading(tree.all) ? WAIT.loading : WAIT.tries;
      if (t >= tries || signal.aborted) {
        if (only && !seen) throw new HandError('not_found', `"${row}" 줄이 지금 화면에 없어요`);
        if (found.length > 1)
          throw new HandError('ambiguous', `"${name}"이(가) ${found.length}개 있어요`);
        throw new HandError('not_found', `"${name}"이(가) ${only ? '꺼져 있어요' : '없어요'}`);
      }
      await this.wait(WAIT.ms);
    }
  }

  /** 이름이 똑같은 것들. 떠 있는 메뉴 · 누를 수 있는 것이 먼저이고, row가 있으면 그 줄에 있는 것만 */
  static pick(all: readonly DeskNode[], name: string, row: string | null): DeskNode[] {
    const want = DeskNames.plain(name);
    const prefer = (list: DeskNode[], test: (n: DeskNode) => boolean) =>
      list.some(test) ? list.filter(test) : list;
    let found = all.filter((n) => DeskNames.plain(n.name) === want);
    found = prefer(found, (n) => !READ_ONLY.has(n.role));
    found = prefer(found, (n) => n.popup === true);
    if (found.length < 2 || !row) return found;
    const near = found.map((node) => ({ node, size: DeskNames.around(all, node, row) }));
    const best = Math.min(...near.map((n) => n.size));
    return best === Number.POSITIVE_INFINITY
      ? found
      : near.filter((n) => n.size === best).map((n) => n.node);
  }

  /** 그 요소를 담고 row의 글이 있는 가장 작은 묶음의 크기. 없으면 무한 */
  private static around(all: readonly DeskNode[], node: DeskNode, row: string): number {
    const want = DeskNames.plain(row);
    let depth = node.depth;
    for (let i = all.indexOf(node); i >= 0; i--) {
      const top = all[i];
      if (!top || (top !== node && top.depth >= depth)) continue;
      depth = top.depth;
      let end = i + 1;
      while ((all[end]?.depth ?? -1) > top.depth) end += 1;
      const inside = all.slice(i, end);
      if (inside.some((n) => DeskNames.plain(`${n.name} ${n.value ?? ''}`).includes(want)))
        return inside.length;
    }
    return Number.POSITIVE_INFINITY;
  }

  private static loading(all: readonly DeskNode[]): boolean {
    return all.some(
      (n) => n.role === 'progressbar' || (n.name.length < 40 && LOADING.test(n.name)),
    );
  }

  static plain(text: string): string {
    return text.replace(/\s+/g, ' ').trim().toLowerCase();
  }
}
