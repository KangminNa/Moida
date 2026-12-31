import type { LaterPress } from '../hands';
import type { ChromeLink } from './chrome-link';
import { PageCheck } from './page-check';
import { findNamed } from './page-find';
import { PageHands } from './page-hands';
import { PageSent } from './page-sent';
import type { PageItem } from './page-shapes';
import { PageTab } from './page-tab';
import { PageView } from './page-view';
import { PageLost } from './page-wire';

// 사람이 자리에 없어 보내기 직전에 멈춘 페이지 (docs/허브.md 8r장). 멈출 때 단추의 이름과 쓴 칸의 값을 적어 두고,
// 돌아온 사람이 누르면 같은 탭 · 같은 주소 · 같은 값 · 하나뿐인 그 단추일 때만 한 번 누른다. 하나라도 다르면 누르지 않는다

/** 사람이 앱에서 눌러 붙을 때 기다리는 시간 · 페이지가 멈추기를 기다리는 시간 (ms) */
const ALLOW_MS = 120_000;
const SETTLE_MS = 3000;

/** 다시 찾을 것. 사진은 이 앱의 메모리에만 둔다 */
export type LaterPage = Omit<LaterPress, 'photo'>;

/**
 * sent(눌렀다) · asks(눌렀더니 페이지가 확인 창을 띄웠다) · refused(눌렀는데 서버가 거절했다) ·
 * changed(그 화면이 아니다. 누르지 않았다) · away(Chrome에 붙지 못했다. 누르지 않았다)
 */
export type LaterEnd = 'sent' | 'asks' | 'refused' | 'changed' | 'away';

export class PageLater {
  constructor(
    private readonly link: Pick<ChromeLink, 'open' | 'connect' | 'used'>,
    /** 다루면 안 되는 주소(Moida의 화면)면 던진다 */
    private readonly own: (url: string) => void,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 지금 누르려던 것. 나중에 같은 것인지 알 수 없으면(이름이 없거나 둘이면) undefined */
  static async of(
    view: PageView,
    item: PageItem,
    written: ReadonlyMap<string, string>,
  ): Promise<LaterPress | undefined> {
    const { page, tab } = view;
    const button = item.name || item.text;
    if (!page || !button || findNamed(page, button, 'press').length !== 1) return undefined;
    const wrote: LaterPress['wrote'][number][] = [];
    for (const [name, text] of written) {
      const now = await PageLater.value(view, name);
      if (now === null) return undefined;
      wrote.push({ name, text, now });
    }
    const url = await tab.url();
    return { tab: tab.id, url, button, wrote, photo: () => PageLater.photo(view) };
  }

  /** 그 화면 그대로면 누른다. 부르는 쪽은 답이 무엇이든 다시 부르지 않는다 (changed · away는 누르지 않은 것) */
  async press(at: LaterPage, signal: AbortSignal): Promise<LaterEnd> {
    const tab = await this.tab(at);
    if (typeof tab === 'string') return tab;
    const inside = (url: string) => {
      try {
        this.own(url);
        return true;
      } catch {
        return false;
      }
    };
    const view = new PageView(tab, this.wait, Date.now, () => [], inside);
    let pressed = false;
    try {
      await tab.focus();
      await view.settled(SETTLE_MS, signal);
      if (tab.dialog || (await tab.url()) !== at.url || !inside(at.url)) return 'changed';
      for (const w of at.wrote)
        if ((await PageLater.value(view, w.name)) !== w.now) return 'changed';
      const found = view.page ? findNamed(view.page, at.button, 'press') : [];
      const [item] = found;
      if (!item || found.length > 1) return 'changed';
      const sent = new PageSent(view, this.wait);
      sent.begin();
      pressed = true;
      await new PageHands(view, this.wait, signal).click(item);
      await view.settled(SETTLE_MS, signal);
      await sent.answered(signal);
      if (tab.dialog) return 'asks';
      return sent.state === 'failed' ? 'refused' : 'sent';
    } catch (error) {
      // 보내고 스스로 닫히는 창이 있다
      if (pressed && error instanceof PageLost) return 'sent';
      if (pressed) throw error;
      return 'changed';
    } finally {
      await view.tab.close();
      this.link.used();
    }
  }

  /** 그 탭을 사람 앞에. 닫혔으면 false */
  async show(at: LaterPage): Promise<boolean> {
    const tab = await this.tab(at);
    if (typeof tab === 'string') return false;
    await tab.send('Page.bringToFront').catch(() => null);
    await tab.close();
    this.link.used();
    return true;
  }

  private async tab(at: LaterPage): Promise<PageTab | 'changed' | 'away'> {
    const wire = this.link.open ?? (await this.link.connect(ALLOW_MS, true));
    if (!wire) return 'away';
    return PageTab.open(wire, at.tab).catch(() => 'changed' as const);
  }

  /** 그 이름의 칸 하나의 지금 값. 없거나 둘이면 null */
  private static async value(view: PageView, name: string): Promise<string | null> {
    const found = view.page ? findNamed(view.page, name, 'field') : [];
    const [item] = found;
    return item && found.length === 1 ? PageCheck.value(view.tab, item) : null;
  }

  private static async photo({ tab }: PageView): Promise<string | null> {
    const shot = await tab
      .send<{ data: string }>('Page.captureScreenshot', { format: 'jpeg', quality: 55 })
      .catch(() => null);
    return shot && `data:image/jpeg;base64,${shot.data}`;
  }
}
