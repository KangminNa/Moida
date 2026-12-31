import { HandError } from '../hands';
import { PAGE_KEYS, type PageKey } from './page-answer';
import type { PageItem } from './page-shapes';
import type { PageView } from './page-view';
import { PageLost } from './page-wire';

// 페이지에 닿는 마우스와 키 (docs/허브.md 8n장). 해도 되는지는 page-acts.ts가 먼저 본다.
// 누르기 전에 보이게 굴리고, 그 점을 다른 것이 덮고 있으면 누르지 않는다. 다른 사이트의 틀 안이면 틀을 품은 자리까지 본다

/** 끄는 동안 옮기는 횟수와 사이 (ms) */
const DRAG_STEPS = 8;
const DRAG_MS = 20;
/** 굴린 뒤 새 줄이 그려지기를 기다리는 시간 · 그대로면 더 불러오기를 기다리는 시간 (ms) */
const WHEEL_MS = 110;
const MORE_MS = 450;
/** 한 번에 굴리는 횟수 · 이만큼 잇달아 그대로면 끝 */
const WHEELS_MAX = 150;
const STILL_MAX = 3;

/** 사이트가 자기 메뉴를 띄우지 않으면 Chrome의 메뉴도 뜨지 않게 하고, 띄웠는지를 기억한다 */
const CATCH_MENU = `function () {
  const w = (this.ownerDocument || this).defaultView;
  const heard = (e) => { w.moidaMenu.own = e.defaultPrevented; e.preventDefault(); };
  w.moidaMenu = { own: true, heard };
  w.addEventListener('contextmenu', heard, { once: true });
}`;
const OWN_MENU = `function () {
  const w = (this.ownerDocument || this).defaultView;
  w.removeEventListener('contextmenu', w.moidaMenu.heard);
  return w.moidaMenu.own;
}`;
/** 그 자리를 굴리는 상자의 높이와 지금 굴린 자리 */
const BOX = `function () {
  const w = (this.ownerDocument || this).defaultView;
  for (let e = this.nodeType === 1 ? this : null; e; e = e.parentElement)
    if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll|overlay/.test(w.getComputedStyle(e).overflowY))
      return [e.clientHeight, e.scrollTop];
  return [w.innerHeight, w.scrollY];
}`;

type Quad = readonly [number, number, number, number, number, number, number, number];
interface Point {
  readonly x: number;
  readonly y: number;
}

export class PageHands {
  constructor(
    private readonly view: PageView,
    private readonly wait: (ms: number) => Promise<unknown>,
    private readonly signal: AbortSignal,
  ) {}

  async click(item: PageItem, button: 'left' | 'right' = 'left', times = 1): Promise<void> {
    const at = await this.place(item);
    this.signal.throwIfAborted();
    await this.mouse('mouseMoved', at, item);
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      await this.mouse('mousePressed', at, item, { button, clickCount });
      await this.mouse('mouseReleased', at, item, { button, clickCount });
    }
  }

  /** 오른쪽 클릭. 그 사이트의 메뉴가 떴으면 true */
  async menu(item: PageItem): Promise<boolean> {
    const { tab } = this.view;
    await tab.call(item.id, item.frame, CATCH_MENU, []);
    await this.click(item, 'right');
    // 누르자 그 줄이 다시 그려졌으면 물어볼 곳이 없다: 떴다고 본다
    return (await tab.call(item.id, item.frame, OWN_MENU, []).catch(() => true)) !== false;
  }

  /** 잡아서 옮긴 뒤 놓는다. 끌기를 Chrome이 맡는 사이트(HTML5)에서는 사람의 화면에서 끌리지 않게 넘겨받아 놓는다 */
  async drag(from: PageItem, to: PageItem): Promise<void> {
    const { tab } = this.view;
    if (!tab.together(from.id, to.id))
      throw new HandError('not_found', '다른 사이트의 틀로는 끌어서 옮기지 못합니다');
    await this.place(to);
    const a = await this.place(from);
    const b = await this.place(to, false);
    this.signal.throwIfAborted();
    const hold = (enabled: boolean) =>
      tab.on(from.id, 'Input.setInterceptDrags', { enabled }, false);
    tab.dragged = null;
    let over = false;
    const move = async (at: Point) => {
      const held = tab.dragged;
      if (!held) return this.mouse('mouseMoved', at, from, { button: 'left', buttons: 1 });
      await this.carry(over ? 'dragOver' : 'dragEnter', at, held, from);
      over = true;
    };
    await hold(true);
    let dropped = false;
    try {
      await this.mouse('mouseMoved', a, from);
      await this.mouse('mousePressed', a, from, { button: 'left', clickCount: 1, buttons: 1 });
      for (let i = 1; i <= DRAG_STEPS + 2; i++) {
        this.signal.throwIfAborted();
        const part = Math.min(1, i / DRAG_STEPS);
        await move({ x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part });
        await this.wait(DRAG_MS);
      }
      if (tab.dragged && over) await this.carry('drop', b, tab.dragged, from);
      dropped = true;
    } finally {
      if (!dropped && tab.dragged) await this.carry('dragCancel', a, tab.dragged, from);
      await this.mouse('mouseReleased', dropped ? b : a, from, { button: 'left', clickCount: 1 });
      await hold(false);
    }
  }

  /** 목록을 굴린다. want를 주면 그 글이 있는 새 줄이 나올 때까지. 새 줄이 나왔는지와 끝까지 갔는지를 알린다 */
  async wheel(item: PageItem | null, want: string, up: boolean) {
    const { tab, page } = this.view;
    const root = page?.root ?? { id: -1, frame: '' };
    // 보이는 줄만 그리는 목록은 굴리면 그 줄이 없어진다: 그때는 줄이 바뀌었는지로 안다
    const box = async () => {
      const ask = tab.call(item?.id ?? root.id, item?.frame ?? root.frame, BOX, []);
      const [tall = 0, top = 0] = ((await ask.catch(() => null)) ?? []) as number[];
      return { tall, top };
    };
    const { tall } = await box();
    const at = item ? await this.place(item) : { x: 400, y: Math.max(1, tall / 2) };
    const near = (l: string) => want !== '' && l.includes(want);
    const before = new Set(this.view.lines.filter(near));
    const deltaY = (up ? -0.85 : 0.85) * (tall || 600);
    let still = 0;
    for (let turn = 1; turn <= WHEELS_MAX; turn++) {
      this.signal.throwIfAborted();
      const was = this.view.lines.join('\n');
      const { top } = await box();
      await this.mouse('mouseWheel', at, item, { deltaX: 0, deltaY });
      await this.wait(WHEEL_MS);
      if (tab.dialog || !(await this.view.read())) return { found: false, end: false };
      if (this.view.lines.some((l) => near(l) && !before.has(l)))
        return { found: true, end: false };
      if (this.view.lines.join('\n') !== was) {
        still = 0;
        if (!want) return { found: true, end: false };
        continue;
      }
      if ((await box()).top !== top) {
        still = 0;
        continue;
      }
      if (++still >= STILL_MAX) return { found: false, end: true };
      await this.wait(MORE_MS);
    }
    return { found: false, end: false };
  }

  /** 있던 글을 모두 고르고 새로 쓴다 */
  async rewrite(text: string): Promise<void> {
    const { tab } = this.view;
    const key = { key: 'a', code: 'KeyA' };
    await tab.act('Input.dispatchKeyEvent', { type: 'keyDown', ...key, commands: ['selectAll'] });
    await tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    if (text) return tab.act('Input.insertText', { text });
    await this.stroke({ key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  }

  /** 커서가 있는 곳에 한 글자씩 친다. 줄바꿈은 Enter, 탭은 Tab */
  async letters(text: string): Promise<void> {
    for (const key of text) {
      this.signal.throwIfAborted();
      if (key === '\n') await this.key('Enter');
      else if (key === '\t') await this.key('Tab');
      else {
        const code = /^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0;
        await this.stroke({ key, windowsVirtualKeyCode: code }, key);
      }
    }
  }

  key(key: PageKey): Promise<void> {
    const code = { key, code: key, windowsVirtualKeyCode: PAGE_KEYS[key] };
    return this.stroke(code, key === 'Enter' ? '\r' : null);
  }

  static label(item: PageItem): string {
    return item.n > 0 ? `[${item.n}]` : `"${item.text}"`;
  }

  private async stroke(code: object, text: string | null = null): Promise<void> {
    const { tab } = this.view;
    const down = { type: 'keyDown', ...code, ...(text === null ? {} : { text }) };
    await tab.act('Input.dispatchKeyEvent', down);
    await tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
  }

  private mouse(type: string, { x, y }: Point, item: PageItem | null, more: object = {}) {
    const all = { type, x, y, button: 'none', ...more };
    const id = item?.id ?? this.view.page?.root.id;
    return this.view.tab.act('Input.dispatchMouseEvent', all, id);
  }

  private carry(type: string, { x, y }: Point, data: unknown, item: PageItem): Promise<void> {
    return this.view.tab.act('Input.dispatchDragEvent', { type, x, y, data }, item.id);
  }

  /** 누를 점. show면 보이게 굴린 뒤 잰다 */
  private async place(item: PageItem, show = true): Promise<Point> {
    const { tab } = this.view;
    const label = PageHands.label(item);
    try {
      if (show) await this.reveal(item.id);
      const { quads } = await tab.on<{ quads: Quad[] }>(item.id, 'DOM.getContentQuads');
      const [q] = quads;
      if (!q) throw new HandError('not_found', `${label}이(가) 보이지 않습니다`);
      const at = { x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2 };
      if (!(await this.clear(item.id, at)))
        throw new HandError('stale_target', `${label} 위를 다른 것이 덮고 있습니다`);
      return at;
    } catch (error) {
      if (error instanceof HandError || error instanceof PageLost) throw error;
      throw new HandError(
        'stale_target',
        show ? `${label}이(가) 사라졌습니다` : '끌 것과 놓을 곳이 한 화면에 함께 보이지 않습니다',
      );
    }
  }

  /** 바깥 틀부터 차례로 보이게 굴린다 */
  private async reveal(id: number): Promise<void> {
    const owner = await this.view.tab.owner(id);
    if (owner !== null) await this.reveal(owner);
    await this.view.tab.on(id, 'DOM.scrollIntoViewIfNeeded');
  }

  /** 그 점의 맨 위에 이것이 있는가. 따로 붙은 틀 안이면 바깥 페이지에서 그 틀이 덮였는지도 본다 */
  private async clear(id: number, { x, y }: Point): Promise<boolean> {
    const { tab, page } = this.view;
    // 자리는 창에서 잰 값인데 이 물음만 굴린 만큼 더한 값을 받는다
    const { cssVisualViewport: view } = await tab.on<{
      cssVisualViewport: { pageX: number; pageY: number };
    }>(id, 'Page.getLayoutMetrics', {}, false);
    const point = { x: Math.round(x + view.pageX), y: Math.round(y + view.pageY) };
    const hit = await tab.on<{ backendNodeId: number }>(id, 'DOM.getNodeForLocation', point, false);
    if (!page?.covers(id, hit.backendNodeId)) return false;
    const owner = await tab.owner(id);
    if (owner === null) return true;
    const { model } = await tab.on<{ model: { content: Quad } }>(owner, 'DOM.getBoxModel');
    return this.clear(owner, { x: x + model.content[0], y: y + model.content[1] });
  }
}
