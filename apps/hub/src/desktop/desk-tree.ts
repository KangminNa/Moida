import { HandError } from '../hands';

// 데스크톱 창의 접근성 나무 (H4). 손가락이 준 요소 목록을 브라우저 손과 같은 글 모양으로 바꾸고
// (`- button "저장" [ref=d12]`), 대상({ref} · {role, name} · {text}, nth)을 ref 하나로 찾는다.
// 비밀 칸은 손가락이 값을 읽지 않고 secure로만 준다. 여기서도 값을 싣지 않는다 (원칙 8)

export interface DeskNode {
  readonly ref: string;
  readonly depth: number;
  readonly role: string;
  readonly name: string;
  readonly value?: string;
  readonly enabled: boolean;
  readonly focus: boolean;
  readonly secure: boolean;
}

type Args = Readonly<Record<string, unknown>>;

export class DeskTree {
  private nodes: DeskNode[] = [];

  /** 새 나무를 받는다 */
  take(raw: unknown): void {
    const list = (raw as { nodes?: unknown })?.nodes;
    this.nodes = Array.isArray(list) ? list.filter(DeskTree.isNode) : [];
  }

  get all(): readonly DeskNode[] {
    return this.nodes;
  }

  node(ref: string): DeskNode | null {
    return this.nodes.find((n) => n.ref === ref) ?? null;
  }

  /** 글 모양. max를 넘으면 자르고 그렇다고 적는다 */
  text(max: number): string {
    const lines = this.nodes.map((n) => {
      const pad = '  '.repeat(Math.min(n.depth, 20));
      const name = n.name ? ` "${n.name.replace(/"/g, '\\"')}"` : '';
      const value = n.secure ? ' [secure]' : n.value ? `: ${n.value}` : '';
      const flags = `${n.enabled ? '' : ' [disabled]'}${n.focus ? ' [focused]' : ''}`;
      return `${pad}- ${n.role}${name}${value}${flags} [ref=${n.ref}]`;
    });
    const out = lines.join('\n');
    return out.length > max
      ? `${out.slice(0, max)}\n… (나무가 길어 잘랐어요. role · name으로 좁혀 고르세요)`
      : out;
  }

  /** 보이는 글 (이름 · 값, 비밀 칸 빼고) */
  words(max: number): string {
    return this.nodes
      .map((n) => [n.name, n.secure ? '' : (n.value ?? '')].filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n')
      .slice(0, max);
  }

  /** 대상 → 요소 하나. 없으면 not_found, 여럿이면 ambiguous */
  find(args: Args): DeskNode {
    if (typeof args.ref === 'string') {
      const node = this.node(args.ref);
      if (!node)
        throw new HandError('stale_target', `${args.ref}는 지난 나무에 없어요. tree로 다시 보세요`);
      return node;
    }
    let found: DeskNode[];
    if (typeof args.role === 'string') {
      const role = args.role;
      const name = typeof args.name === 'string' ? args.name : null;
      const byRole = this.nodes.filter((n) => n.role === role);
      found = name === null ? byRole : byRole.filter((n) => n.name === name);
      if (name !== null && found.length === 0) found = byRole.filter((n) => n.name.includes(name));
    } else if (typeof args.text === 'string') {
      const text = args.text;
      found = this.nodes.filter((n) => n.name === text);
      if (found.length === 0) found = this.nodes.filter((n) => n.name.includes(text));
    } else {
      throw new HandError(
        'not_found',
        '대상이 없어요: ref · role+name · text 가운데 하나를 주세요',
      );
    }
    const what = JSON.stringify({ role: args.role, name: args.name, text: args.text });
    if (found.length === 0) throw new HandError('not_found', `찾지 못했어요: ${what}`);
    if (typeof args.nth === 'number') {
      const one = found[args.nth];
      if (!one)
        throw new HandError('not_found', `${what}는 ${found.length}개예요 (nth ${args.nth})`);
      return one;
    }
    const [only] = found;
    if (found.length > 1 || !only)
      throw new HandError('ambiguous', `${what}가 ${found.length}개예요. nth나 ref로 골라 주세요`);
    return only;
  }

  /** 같은 요소로 보는 모양 (역할 · 이름). 누르기 전에 다시 읽어 견준다 */
  static identity(node: DeskNode): string {
    return `${node.role} "${node.name}"`;
  }

  private static isNode(raw: unknown): raw is DeskNode {
    const n = raw as Partial<DeskNode> | null;
    return (
      !!n &&
      typeof n.ref === 'string' &&
      typeof n.depth === 'number' &&
      typeof n.role === 'string' &&
      typeof n.name === 'string'
    );
  }
}
