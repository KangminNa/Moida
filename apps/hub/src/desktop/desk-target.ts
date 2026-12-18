import { HandError } from '../hands';
import type { DeskClient } from './desk-client';
import { type DeskNode, DeskTree } from './desk-tree';
import type { DeskWindow } from './desk-watch';

// 데스크톱 손의 대상 찾기 (H4, docs/허브.md 8j장). 지금 창의 나무를 읽고, 대상({ref} · {role, name} · {text})을 요소 하나로 찾는다.
// ref는 Moda · L2에게 보여 준 나무(seen)의 것이어야 하고, 손대기 직전에 다시 읽은 나무에서 같은 요소여야 한다 (stale_target).
// 손댄 뒤 화면이 바뀌어도 seen은 그대로 둔다: 본 적 없는 요소를 옛 ref로 누르지 않게 (H4d)

type Args = Readonly<Record<string, unknown>>;

/** 나무 하나에서 읽는 요소 수 */
export const NODES = 400;

/** 이름 · 글로 찾는 대상이 아직 없으면 화면이 늦게 그려지는 것일 수 있어 다시 읽어 본다 (400ms × 5) */
const SETTLE = { tries: 5, ms: 400 };

export class DeskTarget {
  readonly tree = new DeskTree();
  /** 마지막으로 보여 준 나무의 ref → 요소 */
  private seen = new Map<string, DeskNode>();

  constructor(
    private readonly desk: DeskClient,
    private readonly wait: (ms: number) => Promise<unknown> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** 나무를 새로 읽는다 */
  async read(w: DeskWindow, signal: AbortSignal): Promise<void> {
    this.tree.take(await this.desk.call('tree', { window: w.window, max: NODES }, signal));
  }

  /** 새로 읽어 ref와 함께 내보낼 때: 본 나무로 적어 둔다 */
  async show(w: DeskWindow, signal: AbortSignal): Promise<void> {
    await this.read(w, signal);
    this.seen = new Map(this.tree.all.map((n) => [n.ref, n]));
  }

  /** 대상 하나: 나무를 다시 읽고 찾는다. ref는 본 나무의 그 요소여야 한다 */
  async pick(w: DeskWindow, args: Args, signal: AbortSignal): Promise<DeskNode> {
    const was = typeof args.ref === 'string' ? this.seen.get(args.ref) : undefined;
    if (typeof args.ref === 'string' && !was)
      throw new HandError('stale_target', `${args.ref}는 본 나무에 없어요. tree로 다시 보세요`);
    const node = await this.settle(w, args, signal);
    if (was && !DeskTree.same(was, node, this.tree.all))
      throw new HandError(
        'stale_target',
        `${node.ref}가 바뀌었어요 (전: ${DeskTree.identity(was)}). tree로 다시 보거나 role · name · nth로 고르세요`,
      );
    if (!node.enabled) throw new HandError('not_found', `${DeskTree.identity(node)}는 꺼져 있어요`);
    return node;
  }

  /** 나무를 읽고 찾는다. ref가 아닌 대상이 없으면 잠깐씩 기다리며 다시 읽는다 (앱이 막 열렸거나 화면이 바뀌는 중) */
  private async settle(w: DeskWindow, args: Args, signal: AbortSignal): Promise<DeskNode> {
    for (let t = 1; ; t++) {
      await this.read(w, signal);
      try {
        return this.tree.find(args);
      } catch (error) {
        const late = error instanceof HandError && error.code === 'not_found' && !('ref' in args);
        if (!late || t >= SETTLE.tries || signal.aborted) throw error;
      }
      await this.wait(SETTLE.ms);
    }
  }

  /** 확인 뒤 다시 보기 (H3c): 사람이 본 그 요소가 아니면 손대지 않는다 */
  async again(w: DeskWindow, args: Args, node: DeskNode, signal: AbortSignal): Promise<void> {
    await this.read(w, signal);
    const now = this.tree.find(args.ref ? { ref: node.ref } : args);
    if (now.ref !== node.ref || !DeskTree.same(node, now, this.tree.all))
      throw new HandError('stale_target', `확인하는 사이 화면이 바뀌었어요 ("${node.name}")`);
  }

  static has(args: Args): boolean {
    return 'ref' in args || 'role' in args || 'text' in args;
  }

  clear(): void {
    this.tree.take(null);
    this.seen.clear();
  }
}
