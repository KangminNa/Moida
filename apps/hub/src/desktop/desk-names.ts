import { HandError } from '../hands';
import type { DeskClient } from './desk-client';
import { NODES } from './desk-target';
import { type DeskNode, DeskTree } from './desk-tree';
import type { DeskWindow } from './desk-watch';

// 이름으로 누를 곳 하나 찾기 (D1c-2 2026-12-24, docs/허브.md 5m장). 모델 없이 누르므로 이름이 똑같은 것만 본다:
// 일부만 같은 것을 고르면 "저장"이 "저장하지 않음"이 된다. 줄을 정했으면 그 줄의 것만 보고, 여럿이면 누르지 않는다.
// 줄도 한 칸의 글이 똑같아야 한다 (2026-12-25): 일부만 봐서 "블랙"을 찾다가 "블랙 XL"의 단추를 눌렀다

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

/** 여러 줄을 담는 것: 여기까지 올라가서야 줄의 글이 나오면 그 글은 다른 줄의 것이다 */
const MANY_ROWS = new Set(['window', 'document', 'pane', 'list', 'table', 'grid', 'tree']);
/** 사람이 치는 칸의 글은 줄의 이름이 아니다 (검색 칸에 친 "블랙") */
const TYPED = new Set(['textbox', 'combobox']);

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
      if (only && found.length === 1 && only.enabled) return only;
      const tries = DeskNames.loading(tree.all) ? WAIT.loading : WAIT.tries;
      if (t >= tries || signal.aborted) {
        if (row && !only && DeskNames.pick(tree.all, name, null).length > 0)
          throw new HandError('not_found', `"${row}" 줄이 지금 화면에 없어요`);
        if (found.length > 1)
          throw new HandError('ambiguous', `"${name}"이(가) ${found.length}개 있어요`);
        throw new HandError('not_found', `"${name}"이(가) ${only ? '꺼져 있어요' : '없어요'}`);
      }
      await this.wait(WAIT.ms);
    }
  }

  /** 이름이 똑같은 것들. 떠 있는 메뉴 · 누를 수 있는 것이 먼저이고, row가 있으면 하나뿐이어도 그 줄에 있는 것만 */
  static pick(all: readonly DeskNode[], name: string, row: string | null): DeskNode[] {
    const want = DeskNames.plain(name);
    const prefer = (list: DeskNode[], test: (n: DeskNode) => boolean) =>
      list.some(test) ? list.filter(test) : list;
    let found = all.filter((n) => DeskNames.plain(n.name) === want);
    found = prefer(found, (n) => !READ_ONLY.has(n.role));
    found = prefer(found, (n) => n.popup === true);
    if (!row) return found;
    const near = found.map((node) => ({ node, size: DeskNames.around(all, node, row) }));
    const best = Math.min(...near.map((n) => n.size));
    if (best === Number.POSITIVE_INFINITY) return [];
    return near.filter((n) => n.size === best).map((n) => n.node);
  }

  /** 그 요소가 있는 줄의 크기. 글이 비슷할 뿐인 줄이거나 그 줄이 아니면 무한 */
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
      const texts = inside
        .filter((n) => !TYPED.has(n.role))
        .flatMap((n) => [DeskNames.plain(n.name), DeskNames.plain(n.value ?? '')]);
      if (texts.some((t) => t.includes(want)))
        return texts.includes(want) && !MANY_ROWS.has(top.role)
          ? inside.length
          : Number.POSITIVE_INFINITY;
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
