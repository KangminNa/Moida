import type { PageTab } from '../page/page-tab';
import type { Json } from './cdp-shapes';
import type { LiveInput } from './live-press';
import { type Step, TAPE_FIND } from './step-tape';

const FIND_MS = 3000;
const KEYS: Readonly<Record<string, number>> = {
  Enter: 13,
  Escape: 27,
  Tab: 9,
  ' ': 32,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
};

interface Found {
  readonly x: number;
  readonly y: number;
  /** 값을 바로 넣었다 (누를 것이 없다) */
  readonly set: boolean;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// 열어 둔 화면에서 누르고 쓰기 (docs/허브.md 5d-10장): 적어 둔 순서를 다시 하거나, 앱의 사람이 한 것을 그대로 넘긴다
export class LiveHands {
  constructor(
    private readonly tab: PageTab,
    private readonly send: (method: string, params: Json) => Promise<unknown>,
    /** 적고 찾는 코드가 도는 자리. 페이지가 없으면 null */
    private readonly world: () => number | null,
  ) {}

  /** 적어 둔 것 하나를 다시 한다. 못 하면 까닭 */
  async replay(step: Step, signal: AbortSignal): Promise<string | null> {
    if (step.kind === 'secret') return '비밀번호처럼 적어 두지 않는 칸이 있어요';
    if (step.kind === 'key') {
      await this.key(step.key);
      return null;
    }
    const from = Date.now();
    for (;;) {
      signal.throwIfAborted();
      const at = await this.find(step);
      if (at?.set) return null;
      if (at) {
        await this.click(at.x, at.y);
        if (step.kind === 'fill') await this.type(step.text);
        return null;
      }
      if (Date.now() - from > FIND_MS) return `"${step.name || step.tag}"을(를) 찾지 못했어요`;
      await pause(150);
    }
  }

  private async find(step: Step): Promise<Found | null> {
    const world = this.world();
    if (world === null) return null;
    const out = await this.send('Runtime.evaluate', {
      expression: `(${TAPE_FIND})(${JSON.stringify(step)})`,
      contextId: world,
      returnByValue: true,
    }).catch(() => null);
    return (out as { result?: { value?: Found } } | null)?.result?.value ?? null;
  }

  private async click(x: number, y: number): Promise<void> {
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      const button = type === 'mouseMoved' ? 'none' : 'left';
      await this.tab.act('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
    }
  }

  private async type(text: string): Promise<void> {
    const all = { key: 'a', code: 'KeyA' };
    await this.tab.act('Input.dispatchKeyEvent', {
      ...{ type: 'keyDown', ...all },
      commands: ['selectAll'],
    });
    await this.tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...all });
    if (text) await this.tab.act('Input.insertText', { text });
    else await this.key('Backspace', 8);
  }

  private async key(key: string, vk = KEYS[key] ?? 0): Promise<void> {
    const text = key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {};
    const code = { key, code: key === ' ' ? 'Space' : key, windowsVirtualKeyCode: vk };
    await this.tab.act('Input.dispatchKeyEvent', { type: 'keyDown', ...code, ...text });
    await this.tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
  }

  /** 사람이 앱의 화면에서 한 것을 그대로 */
  input(i: LiveInput): void {
    const go = (method: string, params: Json) => void this.send(method, params).catch(() => {});
    if (this.tab.dialog) return;
    if (i.act === 'mouse') {
      const type = { down: 'mousePressed', up: 'mouseReleased', move: 'mouseMoved' }[i.kind];
      const held = i.kind !== 'move' || i.held;
      const button = held ? 'left' : 'none';
      const buttons = held && i.kind !== 'up' ? 1 : 0;
      go('Input.dispatchMouseEvent', {
        type,
        x: i.x,
        y: i.y,
        button,
        buttons,
        clickCount: i.count,
      });
    } else if (i.act === 'wheel')
      go('Input.dispatchMouseEvent', {
        ...{ type: 'mouseWheel', x: i.x, y: i.y },
        ...{ deltaX: i.dx, deltaY: i.dy },
      });
    else if (i.act === 'text') go('Input.insertText', { text: i.text });
    else if (i.act === 'ime')
      go('Input.imeSetComposition', {
        text: i.text,
        selectionStart: i.text.length,
        selectionEnd: i.text.length,
      });
    else {
      const all = i.mods > 0 && i.key.toLowerCase() === 'a' ? { commands: ['selectAll'] } : {};
      const code = { key: i.key, code: i.code, windowsVirtualKeyCode: i.vk, modifiers: i.mods };
      const text = i.key === 'Enter' ? { text: '\r' } : i.key === ' ' ? { text: ' ' } : {};
      go('Input.dispatchKeyEvent', { type: 'keyDown', ...code, ...text, ...all });
      go('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
    }
  }
}
