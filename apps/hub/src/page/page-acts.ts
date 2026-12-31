import type { DeskBrowser } from '../desktop/desk-browser';
import { DeskPolicy } from '../desktop/desk-policy';
import { DeskTouch } from '../desktop/desk-touch';
import { HandError, type VerbContext } from '../hands';
import type { IconLabel } from '../label-book';
import { IconTrust } from './icon-trust';
import { PAGE_KEYS, type PageAct, type PageKey, type PageSpot } from './page-answer';
import type { PageItem } from './page-shapes';
import type { PageView } from './page-view';
import { PageLost } from './page-wire';

// 페이지의 동작 하나하나 (docs/허브.md 8n장). 화면으로 하는 누르기(desk-touch.ts)와 같은 규칙을 지킨다:
// 누를 때마다 사이트와 앱 권한을 보고, 위험한 이름 · 보내기일 수 있는 Enter는 그 컴퓨터의 사람에게 묻는다.
// 비밀번호 · 카드 · 인증 번호 칸에는 쓰지 않는다 (원칙 8). 가려진 것은 누르지 않는다

/** 이보다 긴 이름은 단추가 아니라 목록의 줄 · 글이다 (desk-touch.ts와 같다) */
const NAME_MAX = 40;
/** 글을 내보내는 단추 */
const SENDS = /보내|전송|\b(send|post|submit)\b/i;
/** 값을 통째로 넣는 칸 (날짜 · 시간 · 색). 사람이 바꾼 것과 같은 소식을 페이지에 준다 */
const SET_VALUE = `function (value) {
  this.value = value;
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return this.value;
}`;
const CHOOSE = `function (at) {
  this.selectedIndex = at;
  this.dispatchEvent(new Event('input', { bubbles: true }));
  this.dispatchEvent(new Event('change', { bubbles: true }));
  return this.selectedIndex;
}`;

export interface PageDid {
  readonly text: string;
  readonly name: string;
  readonly sent: string | null;
}

type Quad = readonly [number, number, number, number, number, number, number, number];

export class PageActs {
  /** 마지막으로 쓴 글 (검색 Enter인지) */
  private typed = '';
  /** 마지막으로 쓴 칸이 찾는 칸인가 */
  private search = false;
  /** 이 페이지에서 쓴 칸과 글. 보내기 · Enter를 물을 때 사람에게 보인다 */
  private readonly written = new Map<string, string>();
  private moves = 0;
  /** 알아낸 아이콘 이름을 믿고 누를지, 묻고 기억할지 */
  readonly icons: IconTrust;

  constructor(
    private readonly view: PageView,
    private readonly app: string,
    private readonly browser: Pick<DeskBrowser, 'check' | 'console'>,
    private readonly ctx: VerbContext,
    private readonly wait: (ms: number) => Promise<unknown>,
    guessed: (label: IconLabel) => void = () => {},
  ) {
    this.icons = new IconTrust(ctx, guessed);
  }

  /** 방금 한 동작으로 나갔을 글. 보내기가 아니면 null */
  private out: string | null = null;

  /** 동작 하나. 돌려주는 것은 모델에게 할 말 · 누른 것의 이름 · 나갔을 글 */
  async one(act: PageAct): Promise<PageDid> {
    this.out = null;
    const did = await this.run(act);
    return { ...did, sent: this.out };
  }

  private async run(act: PageAct): Promise<Omit<PageDid, 'sent'>> {
    if (this.view.tab.dialog && act.kind !== 'dialog')
      throw new HandError('stale_target', '페이지의 확인 창에 먼저 답해야 합니다');
    switch (act.kind) {
      case 'press': {
        const name = await this.press(act.at);
        this.typed = '';
        return { text: `"${name}" 누름`, name };
      }
      case 'fill':
        return this.fill(act.n, act.text);
      case 'choose':
        return this.choose(act.n, act.text);
      case 'key':
        await this.key(act.key, act.why);
        return { text: `${act.key} 키`, name: '' };
      case 'find':
        return { text: `"${act.text}"이(가) 있는 줄:\n${this.view.find(act.text)}\n`, name: '' };
      case 'wait':
        await this.wait(act.ms);
        return { text: '기다림', name: '' };
      case 'dialog':
        return this.dialog(act.ok);
    }
  }

  /** 지금 페이지가 이 일의 사이트이고, Moida의 화면이 아닌가 */
  async site(inner: string | null = null): Promise<void> {
    // 확인 창이 떠 있으면 Chrome이 주소를 답하지 않는다. 페이지는 앞에서 본 그대로다
    if (this.view.tab.dialog) return;
    if (!this.ctx.allows(this.app, 'write'))
      throw new HandError('out_of_scope', `${this.app}은 권한 밖이에요`);
    this.browser.check(await this.view.tab.url(), this.ctx);
    if (inner) this.browser.console(inner);
  }

  private async press(at: PageSpot): Promise<string> {
    const item = this.spot(at);
    if (item.kind === 'file')
      throw new HandError('not_found', '파일 고르기는 글로 다룰 수 없습니다. stuck을 내세요');
    if (item.kind === 'select')
      throw new HandError('not_found', `${PageActs.label(item)}은 choose로 고릅니다`);
    await this.site(item.url);
    const wrote = this.wrote();
    const { taught = '', guess } = item;
    const typed = typeof at === 'string' ? at : '';
    const said = [item.name, item.text, typed, taught].filter(Boolean);
    const short = (n: string) => n.length <= NAME_MAX || item.button;
    const risky =
      said.length === 0
        ? '이름 없는 단추'
        : said.find(
            (n) => short(n) && (DeskPolicy.riskyName(n) || (!!wrote && DeskPolicy.outgoing(n))),
          );
    // 알아낸 이름: 흔한 메뉴 그림이고 쓴 글이 없으면 눌러 본다. 아니면 사람에게 한 번 묻고 답을 기억한다
    const doubt = !risky && guess && !this.icons.trusts(guess, wrote);
    if (risky) await this.ask(`"${risky}" 누르기${wrote}`, risky);
    else if (doubt) await this.icons.ask(guess, wrote);
    if (risky || doubt) await this.again(item);
    await this.click(item);
    if (guess) this.icons.pressed(guess);
    if (risky) {
      if (said.some((n) => SENDS.test(n) || DeskPolicy.outgoing(n))) this.out = this.last();
      this.written.clear();
    }
    return taught || item.name || item.text;
  }

  private async fill(n: number, text: string) {
    const item = this.item(n);
    if (item.secret)
      throw new HandError('secure', '비밀번호 · 인증 번호 · 카드 칸은 사람이 직접 넣어요');
    if (item.kind === 'press' || item.kind === 'select' || item.kind === 'file')
      throw new HandError('not_found', `[${n}]은 글을 쓰는 칸이 아닙니다`);
    await this.site(item.url);
    if (item.kind === 'set') await this.set(item, text);
    else {
      await this.click(item);
      await this.type(text);
      this.typed = text;
      this.search = item.search;
    }
    this.wrote();
    this.written.set(item.name, text);
    return { text: `"${item.name}" 칸에 씀`, name: item.name };
  }

  private async set(item: PageItem, text: string): Promise<void> {
    const got = await this.view.tab.call(item.id, item.frame, SET_VALUE, [text]);
    if (got !== text)
      throw new HandError(
        'not_found',
        `[${item.n}]에 넣을 수 없는 값입니다 (날짜는 2026-01-31, 시간은 09:30)`,
      );
  }

  /** 있던 글을 모두 고르고 새로 쓴다 */
  private async type(text: string): Promise<void> {
    const { tab } = this.view;
    const key = { key: 'a', code: 'KeyA' };
    await tab.act('Input.dispatchKeyEvent', { type: 'keyDown', ...key, commands: ['selectAll'] });
    await tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
    if (text) return tab.act('Input.insertText', { text });
    const wipe = { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 };
    await tab.act('Input.dispatchKeyEvent', { type: 'keyDown', ...wipe });
    await tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...wipe });
  }

  private async choose(n: number, text: string) {
    const item = this.item(n);
    if (item.kind !== 'select')
      throw new HandError(
        'not_found',
        `[${n}]은 choose로 고르는 목록이 아닙니다. press로 펼치세요`,
      );
    const at = item.options.indexOf(text.trim());
    if (at < 0) throw new HandError('not_found', `[${n}]에 "${text}"이(가) 없습니다`);
    await this.site(item.url);
    if (DeskPolicy.riskyName(text)) {
      await this.ask(`"${item.name}"에서 "${text}" 고르기`, text);
      await this.again(item);
    }
    const got = await this.view.tab.call(item.id, item.frame, CHOOSE, [at]);
    if (got !== at) throw new HandError('not_found', `[${n}]에서 고르지 못했습니다`);
    return { text: `"${item.name}"에서 "${text}" 고름`, name: text };
  }

  private async key(key: PageKey, why: string): Promise<void> {
    await this.site();
    if (key === 'Enter' && !(this.search && DeskTouch.searching(why, this.typed, this.app))) {
      await this.ask(`Enter 키${this.wrote()}`, 'Enter');
      await this.site();
    }
    const { tab } = this.view;
    const code = { key, code: key, windowsVirtualKeyCode: PAGE_KEYS[key] };
    const text = key === 'Enter' ? { text: '\r' } : {};
    await tab.act('Input.dispatchKeyEvent', { type: 'keyDown', ...code, ...text });
    await tab.act('Input.dispatchKeyEvent', { type: 'keyUp', ...code });
    if (key !== 'Enter') return;
    if (!this.search) this.out = this.last();
    this.typed = '';
    this.written.clear();
  }

  /** 페이지의 확인 창. 떠나기 · 위험한 말이면 사람에게 묻는다 */
  private async dialog(ok: boolean) {
    const { tab } = this.view;
    const { dialog } = tab;
    if (!dialog) throw new HandError('stale_target', '확인 창이 이미 닫혔습니다');
    if (ok && dialog.type !== 'alert') {
      const leaving = dialog.type === 'beforeunload';
      if (leaving || DeskPolicy.riskyName(dialog.message))
        await this.ask(
          leaving ? '저장하지 않은 내용을 두고 나가기' : `"${dialog.message}"에 확인 누르기`,
          '확인',
        );
      if (tab.dialog !== dialog) throw new HandError('stale_target', '확인 창이 바뀌었습니다');
    }
    await tab.reply(ok);
    return { text: `확인 창에서 ${ok ? '확인' : '취소'} 누름`, name: '' };
  }

  private async click(item: PageItem): Promise<void> {
    const { x, y } = await this.place(item);
    this.ctx.signal.throwIfAborted();
    const { tab } = this.view;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      const button = type === 'mouseMoved' ? 'none' : 'left';
      await tab.act('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
    }
  }

  /** 누를 점. 보이게 굴린 뒤, 그 점에 다른 것이 덮여 있으면 누르지 않는다 */
  private async place(item: PageItem): Promise<{ readonly x: number; readonly y: number }> {
    const { tab, page } = this.view;
    const label = PageActs.label(item);
    try {
      await tab.send('DOM.scrollIntoViewIfNeeded', { backendNodeId: item.id });
      const { quads } = await tab.send<{ quads: Quad[] }>('DOM.getContentQuads', {
        backendNodeId: item.id,
      });
      const [q] = quads;
      if (!q) throw new HandError('not_found', `${label}이(가) 보이지 않습니다`);
      const x = (q[0] + q[4]) / 2;
      const y = (q[1] + q[5]) / 2;
      // 자리는 창에서 잰 값인데 이 물음만 굴린 만큼 더한 값을 받는다
      const { cssVisualViewport: at } = await tab.send<{
        cssVisualViewport: { pageX: number; pageY: number };
      }>('Page.getLayoutMetrics');
      const hit = await tab.send<{ backendNodeId: number }>('DOM.getNodeForLocation', {
        x: Math.round(x + at.pageX),
        y: Math.round(y + at.pageY),
      });
      if (!page?.covers(item.id, hit.backendNodeId))
        throw new HandError('stale_target', `${label} 위를 다른 것이 덮고 있습니다`);
      return { x, y };
    } catch (error) {
      if (error instanceof HandError || error instanceof PageLost) throw error;
      throw new HandError('stale_target', `${label}이(가) 사라졌습니다`);
    }
  }

  /** 사람이 답하는 사이 바뀌었을 수 있다: 물어본 그것이 그대로 있을 때만 누른다 */
  private async again(item: PageItem): Promise<void> {
    await this.view.read();
    await this.site(item.url);
    const now = this.view.page?.where(item.id);
    if (now?.name !== item.name && now?.text !== item.text)
      throw new HandError('stale_target', `확인하는 사이 페이지가 바뀌었습니다 ("${item.name}")`);
  }

  private async ask(what: string, name: string): Promise<void> {
    if (!(await this.ctx.ask(what))) throw new HandError('declined', `"${name}"를 거절했어요`);
    this.ctx.signal.throwIfAborted();
  }

  /** 마지막으로 쓴 글. 쓴 것이 없으면 null */
  private last(): string | null {
    return [...this.written.values()].at(-1) || null;
  }

  /** 확인 창에 붙이는 쓴 글. 다른 페이지로 갔으면 앞 페이지의 것은 잊는다 */
  private wrote(): string {
    const { moves } = this.view.tab;
    if (this.moves !== moves) this.written.clear();
    this.moves = moves;
    const list = [...this.written].map(([name, text]) => (name ? `${name}: ${text}` : text));
    return list.length > 0 ? ` · 쓴 글: ${list.join(' / ')}` : '';
  }

  private spot(at: PageSpot): PageItem {
    if (typeof at === 'number') return this.item(at);
    const found = this.view.page?.named(at) ?? [];
    const [one] = found;
    if (!one || found.length > 1)
      throw new HandError(
        one ? 'ambiguous' : 'not_found',
        `"${at}"과(와) 똑같은 글이 ${found.length}곳입니다`,
      );
    return one;
  }

  private item(n: number): PageItem {
    const item = this.view.page?.items.get(n);
    if (!item) throw new HandError('not_found', `[${n}]은 지금 페이지에 없습니다`);
    return item;
  }

  private static label(item: PageItem): string {
    return item.n > 0 ? `[${item.n}]` : `"${item.text}"`;
  }
}
