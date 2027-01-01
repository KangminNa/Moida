import type { DeskBrowser } from '../desktop/desk-browser';
import { DeskPolicy } from '../desktop/desk-policy';
import { HandError, type VerbContext } from '../hands';
import type { IconLabel } from '../label-book';
import { IconTrust } from './icon-trust';
import { DRAGGED, type PageAct, type PageKey, type PageSpot } from './page-answer';
import { PageFiles } from './page-files';
import { around, callName } from './page-find';
import { PageHands } from './page-hands';
import { PageMoves } from './page-moves';
import { PageReach } from './page-reach';
import { PageRules } from './page-rules';
import type { PageItem } from './page-shapes';
import type { PageView } from './page-view';

// 페이지의 동작 하나하나 (docs/허브.md 8n장). 화면으로 하는 누르기(desk-touch.ts)와 같은 규칙을 지킨다:
// 누를 때마다 사이트와 앱 권한을 보고, 위험한 이름 · 보내기일 수 있는 Enter는 그 컴퓨터의 사람에게 묻는다.
// 비밀번호 · 카드 · 인증 번호 칸에는 쓰지 않는다 (원칙 8). 가려진 것은 누르지 않는다

/** 이보다 긴 이름은 단추가 아니라 목록의 줄 · 글이다 (desk-touch.ts와 같다) */
const NAME_MAX = 40;
/** 표의 칸 하나나 여럿 (B5, B5:C9) */
const CELL = /^[a-z]{1,3}\d{1,7}(:[a-z]{1,3}\d{1,7})?$/i;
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

const WORDS = { press: '누름', double: '두 번 누름', right: '오른쪽 클릭' } as const;

export interface PageDid {
  readonly text: string;
  readonly name: string;
  readonly sent: string | null;
}

export class PageActs {
  private readonly rules: PageRules;
  private readonly hands: PageHands;
  private readonly moves: PageMoves;
  /** 이름으로 적은 것이 나타날 때까지 기다린다 */
  readonly reach: PageReach;
  /** 알아낸 아이콘 이름을 믿고 누를지, 묻고 기억할지 */
  readonly icons: IconTrust;

  constructor(
    private readonly view: PageView,
    app: string,
    browser: Pick<DeskBrowser, 'check' | 'console'>,
    ctx: VerbContext,
    private readonly wait: (ms: number) => Promise<unknown>,
    guessed: (label: IconLabel) => void = () => {},
    /** 맡은 할 일의 글: 여기 적힌 파일만 올린다 */
    task = '',
  ) {
    this.hands = new PageHands(view, wait, ctx.signal);
    this.reach = new PageReach(view, wait, ctx.signal);
    this.rules = new PageRules(view, app, browser, ctx, this.reach);
    this.moves = new PageMoves(view, this.rules, this.hands, new PageFiles(ctx, task), wait);
    this.icons = new IconTrust(ctx, guessed);
  }

  /** 방금 값을 넣은 칸 */
  item: PageItem | null = null;
  /** 방금 한 동작으로 나갔을 글. 보내기가 아니면 null */
  private out: string | null = null;

  /** 지금 페이지가 이 일의 사이트인가 */
  site(): Promise<void> {
    return this.rules.site();
  }

  /** 앞에서 누른 것이 파일 고르는 창을 열려고 했으면 그 말. 창은 사람의 화면에 뜨지 않는다 */
  picked(): string {
    const { tab } = this.view;
    const open = tab.picking !== null;
    tab.picking = null;
    return open ? ' · 파일 고르는 창이 열렸습니다. 같은 번호에 file로 파일을 넣습니다' : '';
  }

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
      case 'press':
      case 'double':
      case 'right':
        return this.press(act.at, act.kind, act);
      case 'drag':
        return this.moves.drag(act.at, act.to);
      case 'file':
        return this.moves.file(act.at, act.paths);
      case 'type':
        return this.moves.letters(act.text);
      case 'scroll':
        return this.moves.scroll(act.at, act.find, act.up);
      case 'fill':
        return this.fill(act.at, act.text);
      case 'choose':
        return this.choose(act.at, act.text);
      case 'key':
        await this.key(act.key, act.why);
        return { text: `${act.key} 키`, name: '' };
      case 'find':
        await this.reach.shown(act.text);
        return { text: `"${act.text}"이(가) 있는 줄:\n${this.view.find(act.text)}\n`, name: '' };
      case 'wait':
        await this.wait(act.ms);
        return { text: '기다림', name: '' };
      case 'dialog':
        return this.dialog(act.ok);
    }
  }

  private async press(
    at: PageSpot,
    how: 'press' | 'double' | 'right',
    { row, as }: { row?: true; as?: string },
  ) {
    const item = await this.rules.spot(at, row ? 'row' : 'press', undefined, as);
    if (item.kind === 'file')
      throw new HandError('not_found', `${PageHands.label(item)}은 file로 파일을 넣습니다`);
    if (item.kind === 'select')
      throw new HandError('not_found', `${PageHands.label(item)}은 choose로 고릅니다`);
    await this.rules.site(item.url);
    const wrote = this.rules.wrote();
    const { taught = '', guess } = item;
    const typed = typeof at === 'string' ? at : '';
    const near = around(this.view.page, item);
    const said = [item.name, item.text, typed, taught, ...near].filter(Boolean);
    const short = (n: string) => n.length <= NAME_MAX || item.button;
    const risky =
      said.length === 0
        ? item.plain
          ? undefined
          : '이름 없는 단추'
        : said.find(
            (n) => short(n) && (DeskPolicy.riskyName(n) || (!!wrote && DeskPolicy.outgoing(n))),
          );
    // 알아낸 이름: 흔한 메뉴 그림이고 쓴 글이 없으면 눌러 본다. 아니면 사람에게 한 번 묻고 답을 기억한다
    const doubt = !risky && guess && !this.icons.trusts(guess, wrote);
    if (risky)
      await this.rules.ask(`"${risky}" 누르기${wrote}`, risky, how === 'press' ? item : undefined);
    else if (doubt) await this.icons.ask(guess, wrote);
    if (risky || doubt) await this.rules.again(item);
    const { tab } = this.view;
    tab.picking = null;
    let more = '';
    if (how === 'right') {
      if (!(await this.hands.menu(item)))
        more = '. 이 자리에는 사이트의 오른쪽 클릭 메뉴가 없습니다';
    } else await this.hands.click(item, 'left', how === 'double' ? 2 : 1);
    if (guess) this.icons.pressed(guess);
    if (risky) {
      if (said.some((n) => SENDS.test(n) || DeskPolicy.outgoing(n))) this.out = this.rules.last();
      this.rules.written.clear();
    }
    this.rules.typed = '';
    this.rules.search = false;
    this.rules.board = item.plain && item.kind === 'press' && how !== 'right' && !item.button;
    const name = taught || item.name || item.text;
    return { text: `"${name}" ${WORDS[how]}${more}`, name };
  }

  private async fill(at: PageSpot, text: string) {
    const item = await this.rules.spot(at, 'field');
    this.item = item;
    const name = callName(this.view.page, item);
    if (item.secret)
      throw new HandError('secure', '비밀번호 · 인증 번호 · 카드 칸은 사람이 직접 넣어요');
    if (item.kind === 'press' || item.kind === 'select' || item.kind === 'file')
      throw new HandError('not_found', `[${item.n}]은 글을 쓰는 칸이 아닙니다`);
    await this.rules.site(item.url);
    if (item.kind === 'set') await this.set(item, text);
    else {
      await this.hands.click(item);
      await this.hands.rewrite(text);
      this.rules.board = false;
      this.rules.typed = text;
      this.rules.search = item.search;
    }
    this.rules.wrote();
    this.rules.written.set(name, text);
    return { text: `"${name}" 칸에 씀`, name };
  }

  private async set(item: PageItem, text: string): Promise<void> {
    const got = await this.view.tab.call(item.id, item.frame, SET_VALUE, [text]);
    if (got !== text)
      throw new HandError(
        'not_found',
        `[${item.n}]에 넣을 수 없는 값입니다 (날짜는 2026-01-31, 시간은 09:30)`,
      );
  }

  private async choose(spot: PageSpot, text: string) {
    // 앞의 것을 고르면 채워지는 목록도 있다: 고를 것이 나올 때까지 본다
    const want = text.trim();
    const item = await this.rules.spot(spot, 'select', (i) => i.options.includes(want));
    const { n } = item;
    this.item = item;
    if (item.kind !== 'select')
      throw new HandError(
        'not_found',
        `[${n}]은 choose로 고르는 목록이 아닙니다. press로 펼치세요`,
      );
    const at = item.options.indexOf(want);
    if (at < 0) throw new HandError('not_found', `[${n}]에 "${text}"이(가) 없습니다`);
    await this.rules.site(item.url);
    const name = callName(this.view.page, item);
    if (DeskPolicy.riskyName(text)) {
      await this.rules.ask(`"${name}"에서 "${text}" 고르기`, text);
      await this.rules.again(item);
    }
    const got = await this.view.tab.call(item.id, item.frame, CHOOSE, [at]);
    if (got !== at) throw new HandError('not_found', `[${n}]에서 고르지 못했습니다`);
    return { text: `"${name}"에서 "${text}" 고름`, name: `${name}${DRAGGED}${text}` };
  }

  private async key(key: PageKey, why: string): Promise<void> {
    await this.rules.site();
    if (key === 'Enter') await this.rules.enter(why);
    await this.hands.key(key);
    if (key !== 'Enter') return;
    // 표의 이름 상자에 B5를 넣으면 커서가 그림 속 그 칸으로 간다
    if (this.rules.search && CELL.test(this.rules.typed) && this.view.page?.boards.length) {
      this.rules.board = true;
      this.rules.search = false;
    }
    if (!this.rules.search && !this.rules.board) this.out = this.rules.last();
    this.rules.typed = '';
    this.rules.written.clear();
  }

  /** 페이지의 확인 창. 떠나기 · 위험한 말이면 사람에게 묻는다 */
  private async dialog(ok: boolean) {
    const { tab } = this.view;
    const { dialog } = tab;
    if (!dialog) throw new HandError('stale_target', '확인 창이 이미 닫혔습니다');
    if (ok && dialog.type !== 'alert') {
      const leaving = dialog.type === 'beforeunload';
      if (leaving || DeskPolicy.riskyName(dialog.message))
        await this.rules.ask(
          leaving ? '저장하지 않은 내용을 두고 나가기' : `"${dialog.message}"에 확인 누르기`,
          '확인',
        );
      if (tab.dialog !== dialog) throw new HandError('stale_target', '확인 창이 바뀌었습니다');
    }
    await tab.reply(ok);
    return { text: `확인 창에서 ${ok ? '확인' : '취소'} 누름`, name: '' };
  }
}
