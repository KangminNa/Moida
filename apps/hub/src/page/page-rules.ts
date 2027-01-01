import type { DeskBrowser } from '../desktop/desk-browser';
import { DeskTouch } from '../desktop/desk-touch';
import { HandError, type VerbContext } from '../hands';
import type { PageSpot } from './page-answer';
import type { PageWant } from './page-find';
import { PageLater } from './page-later';
import type { PageReach } from './page-reach';
import type { PageItem } from './page-shapes';
import type { PageView } from './page-view';

// 페이지에 손대기 전에 보는 것 (docs/허브.md 8n장): 사이트와 앱 권한, 사람에게 묻기, 물은 뒤 그대로인지,
// 그리고 무엇을 어디에 썼는지. 동작은 page-acts.ts와 page-moves.ts가 한다

export class PageRules {
  /** 마지막으로 쓴 글 (검색 Enter인지) */
  typed = '';
  /** 마지막으로 쓴 칸이 찾는 칸인가 */
  search = false;
  /** 마지막으로 누른 것이 그림으로 그린 화면인가 */
  board = false;
  /** 이 페이지에서 쓴 칸과 글. 보내기 · Enter를 물을 때 사람에게 보인다 */
  readonly written = new Map<string, string>();
  /** 그림으로 그린 화면에 치는 Enter를 사람이 허락했는가 */
  private entering = false;
  private moves = 0;

  constructor(
    private readonly view: PageView,
    private readonly app: string,
    private readonly browser: Pick<DeskBrowser, 'check' | 'console'>,
    private readonly ctx: VerbContext,
    private readonly reach: PageReach,
  ) {}

  /** 지금 페이지가 이 일의 사이트이고, Moida의 화면이 아닌가 */
  async site(inner: string | null = null): Promise<void> {
    // 확인 창이 떠 있으면 Chrome이 주소를 답하지 않는다. 페이지는 앞에서 본 그대로다
    if (this.view.tab.dialog) return;
    if (!this.ctx.allows(this.app, 'write'))
      throw new HandError('out_of_scope', `${this.app}은 권한 밖이에요`);
    this.browser.check(await this.view.tab.url(), this.ctx);
    if (!inner) return;
    // 품은 틀까지 읽는 일이면 그 틀의 사이트도 이 일의 범위여야 한다
    if (this.view.inside && /^https?:/.test(inner)) this.browser.check(inner, this.ctx);
    else this.browser.console(inner);
  }

  /** Enter를 눌러도 되는가: 찾는 칸이면 그냥, 그림으로 그린 화면이면 그 페이지에서 한 번만 묻는다 */
  async enter(why: string): Promise<void> {
    if (this.search && DeskTouch.searching(why, this.typed, this.app)) return;
    const wrote = this.wrote();
    if (this.board) await this.steady();
    if (this.board && this.entering) return;
    await this.ask(
      this.board ? `그림으로 그린 화면에 Enter로 넣기${wrote}` : `Enter 키${wrote}`,
      'Enter',
    );
    await this.site();
    this.entering = this.board;
  }

  /** 그림으로 그린 화면에 치려던 키가 다른 단추에 닿지 않는가: Tab으로 커서가 옮겨 갔을 수 있다 */
  async steady(): Promise<void> {
    await this.view.read();
    const { page } = this.view;
    if (page?.guarded)
      throw new HandError('secure', '비밀번호 · 인증 번호 · 카드 칸은 사람이 직접 넣어요');
    if (page?.held())
      throw new HandError(
        'stale_target',
        '커서가 그림 밖의 단추로 옮겨 갔습니다. 그림을 다시 누릅니다',
      );
  }

  /** 사람이 답하는 사이 바뀌었을 수 있다: 물어본 그것이 그대로 있을 때만 누른다 */
  async again(item: PageItem): Promise<void> {
    await this.view.read();
    await this.site(item.url);
    const now = this.view.page?.where(item.id);
    if (now?.name !== item.name && now?.text !== item.text)
      throw new HandError('stale_target', `확인하는 사이 페이지가 바뀌었습니다 ("${item.name}")`);
  }

  /** item: 물은 뒤 바로 누를 것. 아무도 답하지 않으면 멈춰 두었다가 누른다 (page-later.ts) */
  async ask(what: string, name: string, item?: PageItem): Promise<void> {
    const later = item && (await PageLater.of(this.view, item, this.written));
    if (!(await this.ctx.ask(what, undefined, later)))
      throw new HandError('declined', `"${name}"를 거절했어요`);
    this.ctx.signal.throwIfAborted();
  }

  /** 마지막으로 쓴 글. 쓴 것이 없으면 null */
  last(): string | null {
    return [...this.written.values()].at(-1) || null;
  }

  /** 확인 창에 붙이는 쓴 글. 다른 페이지로 갔으면 앞 페이지의 것은 잊는다 */
  wrote(): string {
    const { moves } = this.view.tab;
    if (this.moves !== moves) {
      this.written.clear();
      this.entering = false;
    }
    this.moves = moves;
    const list = [...this.written].map(([name, text]) => (name ? `${name}: ${text}` : text));
    return list.length > 0 ? ` · 쓴 글: ${list.join(' / ')}` : '';
  }

  /** 번호면 그것을, 이름이면 나타날 때까지 기다려 하나일 때만 */
  async spot(
    at: PageSpot,
    want: PageWant = 'press',
    ready?: (item: PageItem) => boolean,
    as?: string,
  ): Promise<PageItem> {
    return typeof at === 'number' ? this.item(at) : this.reach.find(at, want, ready, as);
  }

  private item(n: number): PageItem {
    const item = this.view.page?.items.get(n);
    if (!item) throw new HandError('not_found', `[${n}]은 지금 페이지에 없습니다`);
    return item;
  }
}
