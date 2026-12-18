import { HandError } from '../hands';

// 데스크톱 창의 접근성 나무 (H4). 손가락이 준 요소 목록을 브라우저 손과 같은 글 모양으로 바꾸고
// (`- button "저장" [ref=d12]`), 대상({ref} · {role, name} · {text}, nth)을 ref 하나로 찾는다.
// 비밀 칸은 손가락이 값을 읽지 않고 secure로만 준다. 여기서도 값을 싣지 않는다 (원칙 8)
// 상태(체크 · 고름 · 펼침)는 브라우저 손과 같은 말로 적는다. 이름 없는 단추 · 항목은 그 안의 글을 이름으로 쓴다.
// 같은 요소인가(same)는 역할 · 이름으로 보고, 같은 역할 · 이름이 여럿이면 손가락이 준 key까지 본다 (H4d)

export interface DeskNode {
  readonly ref: string;
  readonly depth: number;
  readonly role: string;
  readonly name: string;
  readonly value?: string;
  readonly enabled: boolean;
  readonly focus: boolean;
  readonly secure: boolean;
  /** 체크 상자 · 라디오 · 켜고 끄는 단추 */
  readonly checked?: 'on' | 'off' | 'mixed';
  /** 고른 탭 · 줄 · 항목 */
  readonly selected?: boolean;
  /** 펼쳤는가 (펼칠 수 있는 것만) */
  readonly expanded?: boolean;
  /** 앱이 붙인 고정 이름 (AutomationId · AXIdentifier). 이름이 없을 때만 나무에 적는다. 대상 찾기에는 쓰지 않는다 */
  readonly id?: string;
  /** 같은 요소면 같은 값 (RuntimeId · 요소의 해시). 같은 역할 · 이름이 여럿일 때 가린다 */
  readonly key?: string;
  /** 창 밖에 떠 있는 메뉴 · 목록의 요소 */
  readonly popup?: boolean;
}

/** 이름이 없으면 안의 글을 이름으로 쓰는 역할 */
const NAMED_BY_TEXT = new Set([
  'button',
  'link',
  'listitem',
  'menuitem',
  'tab',
  'treeitem',
  'checkbox',
  'radio',
  'row',
  'cell',
]);
/** 안의 글을 찾는 깊이 */
const TEXT_DEPTH = 3;

type Args = Readonly<Record<string, unknown>>;

export class DeskTree {
  private nodes: DeskNode[] = [];
  /** 손가락이 다 읽지 못했다 (요소 수 한도 · 마감 · 읽지 못한 요소) */
  private cut = false;

  /** 새 나무를 받는다 */
  take(raw: unknown): void {
    const list = (raw as { nodes?: unknown })?.nodes;
    const nodes: DeskNode[] = Array.isArray(list) ? list.filter(DeskTree.isNode) : [];
    this.nodes = nodes.map((n, i) => (n.name ? n : DeskTree.named(n, nodes, i)));
    this.cut = (raw as { cut?: unknown })?.cut === true;
  }

  get all(): readonly DeskNode[] {
    return this.nodes;
  }

  node(ref: string): DeskNode | null {
    return this.nodes.find((n) => n.ref === ref) ?? null;
  }

  /** 글 모양. max를 넘으면 자르고 그렇다고 적는다 */
  text(max: number): string {
    const lines: string[] = [];
    let floating = false;
    for (const n of this.nodes) {
      if (n.popup && !floating) lines.push('(떠 있는 메뉴)');
      floating = n.popup === true;
      lines.push(`${DeskTree.line(n)} [ref=${n.ref}]`);
    }
    const out = lines.join('\n');
    if (out.length > max)
      return `${out.slice(0, max)}\n… (나무가 길어 잘랐어요. role · name으로 좁혀 고르세요)`;
    return this.cut
      ? `${out}\n… (다 읽지 못했어요: 요소가 많거나 앱이 느려요. 보이지 않는 것은 role · name으로 고르거나 scroll 뒤 다시 보세요)`
      : out;
  }

  /** 견줄 모양: ref · key 없이 (손댄 뒤 화면이 바뀌었는지 볼 때) */
  sign(): string {
    return this.nodes.map(DeskTree.line).join('\n');
  }

  /** 보이는 글 (이름 · 값, 비밀 칸 빼고) */
  words(max: number): string {
    return this.nodes
      .map((n) => [n.name, n.secure ? '' : (n.value ?? '')].filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n')
      .slice(0, max);
  }

  /** 찾지 못했을 때 Moda · L2가 고를 수 있게 비슷한 요소를 몇 개 적는다 (이름의 낱말이 겹치거나 같은 역할) */
  private near(args: Args): string {
    const asked = String(args.name ?? args.text ?? '').toLowerCase();
    const words = asked.split(/\s+/).filter((w) => w.length >= 2);
    const like = (n: DeskNode) => {
      const name = n.name.toLowerCase();
      if (name === '') return false;
      if (words.some((w) => name.includes(w))) return true;
      return name.length >= 2 && asked.includes(name);
    };
    const picks = this.nodes.filter(like);
    const role = typeof args.role === 'string' ? args.role : null;
    const same = role === null ? [] : this.nodes.filter((n) => n.role === role && n.name !== '');
    const shown = [...new Set([...picks, ...same])].slice(0, 8);
    if (shown.length === 0)
      return '. 비슷한 것도 없어요: 다른 창 · 데스크톱이거나 굴려야 보일 수 있어요';
    return `. 비슷한 것: ${shown.map((n) => `${n.role} "${n.name.slice(0, 40)}"`).join(', ')}`;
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
    if (found.length === 0)
      throw new HandError('not_found', `찾지 못했어요: ${what}${this.near(args)}`);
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

  /** 사람에게 보일 모양 (역할 · 이름) */
  static identity(node: DeskNode): string {
    return `${node.role} "${node.name}"`;
  }

  /**
   * 같은 요소인가: 역할 · 이름이 같아야 한다. 그 역할 · 이름이 나무(all)에 하나뿐이면 그것으로 충분하고,
   * 여럿이면 key까지 같아야 한다 (key가 없으면 가릴 수 없어 다르다고 본다)
   */
  static same(was: DeskNode, now: DeskNode, all: readonly DeskNode[]): boolean {
    if (was.role !== now.role || was.name !== now.name) return false;
    const twins = all.filter((n) => n.role === now.role && n.name === now.name).length;
    return twins <= 1 || (was.key !== undefined && was.key === now.key);
  }

  private static line(n: DeskNode): string {
    const pad = '  '.repeat(Math.min(n.depth, 20));
    const name = n.name ? ` "${n.name.replace(/"/g, '\\"')}"` : n.id ? ` [id=${n.id}]` : '';
    const value = n.secure ? ' [secure]' : n.value ? `: ${n.value}` : '';
    const flags = [
      n.enabled ? '' : ' [disabled]',
      n.focus ? ' [focused]' : '',
      n.checked === 'on' ? ' [checked]' : n.checked === 'mixed' ? ' [mixed]' : '',
      n.selected ? ' [selected]' : '',
      n.expanded === true ? ' [expanded]' : n.expanded === false ? ' [collapsed]' : '',
    ].join('');
    return `${pad}- ${n.role}${name}${value}${flags}`;
  }

  /** 이름 없는 단추 · 항목은 그 안의 첫 글을 이름으로 */
  private static named(n: DeskNode, all: readonly DeskNode[], at: number): DeskNode {
    if (n.secure || !NAMED_BY_TEXT.has(n.role)) return n;
    for (let i = at + 1; i < all.length; i++) {
      const child = all[i];
      if (!child || child.depth <= n.depth) break;
      if (child.depth > n.depth + TEXT_DEPTH || child.secure) continue;
      if (child.role === 'text' && child.name) return { ...n, name: child.name };
    }
    return n;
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
