import { DeskTabs } from '../desktop/desk-tabs';
import { PageTab } from './page-tab';
import type { PageWire } from './page-wire';

// 다룰 탭 고르기 (docs/허브.md 8n장). 어느 탭인지 하나로 정해지지 않으면 고르지 않는다

/** 같은 주소의 탭이 이보다 많으면 고르지 않는다 */
const SAME_MAX = 4;

export class PagePick {
  /** 주소가 같고 지금 보이는 탭. 하나가 아니면 null */
  static async find(
    wire: PageWire,
    url: string,
    title: string,
    focus = true,
  ): Promise<PageTab | null> {
    const pages = (await PageTab.targets(wire)).filter((t) => PagePick.same(t.url, url));
    if (pages.length === 0 || pages.length > SAME_MAX) return null;
    const seen: PageTab[] = [];
    for (const page of pages) {
      const tab = await PageTab.open(wire, page.targetId);
      if (await tab.visible()) seen.push(tab);
      else await tab.close();
    }
    const named = seen.filter((tab) => {
      const name = pages.find((t) => t.targetId === tab.id)?.title;
      return !!name && title.startsWith(name);
    });
    const mine = seen.length === 1 ? seen[0] : named.length === 1 ? named[0] : undefined;
    for (const tab of seen) if (tab !== mine) await tab.close();
    if (focus) await mine?.focus();
    return mine ?? null;
  }

  /** 주소가 맞고 지금 보이는 탭. 하나가 아니면 null */
  static async shown(wire: PageWire, fits: (url: string) => boolean): Promise<PageTab | null> {
    const seen: PageTab[] = [];
    for (const page of (await PageTab.targets(wire)).filter((t) => fits(t.url))) {
      const tab = await PageTab.open(wire, page.targetId);
      if (await tab.visible()) seen.push(tab);
      else await tab.close();
    }
    const [one] = seen;
    if (one && seen.length === 1) return one;
    for (const tab of seen) await tab.close();
    return null;
  }

  /**
   * 화면이 잠겨 있을 때 (8r장): 이름이 맞는 탭, 없으면 주소를 뒤에서 새 탭으로 연다. 어느 탭이 보이는지는 묻지 않는다.
   * fits가 아니라고 한 주소의 탭은 고르지 않는다
   */
  static async away(
    wire: PageWire,
    want: { readonly tab: string | null; readonly url: string | null },
    fits: (url: string) => boolean,
  ): Promise<{ tab: PageTab; fresh: boolean } | null> {
    const pages = want.tab ? (await PageTab.targets(wire)).filter((t) => fits(t.url)) : [];
    const [found] = DeskTabs.named(pages, want.tab ?? '');
    let id = found?.targetId;
    if (!id && want.url)
      id = (
        await wire.send<{ targetId: string }>('Target.createTarget', {
          url: want.url,
          background: true,
        })
      ).targetId;
    if (!id) return null;
    const tab = await PageTab.open(wire, id);
    return { tab: await tab.hide(), fresh: !found };
  }

  /** 뒤에서 여는 빈 탭. 다 쓰면 shut으로 닫는다 */
  static async blank(wire: PageWire): Promise<PageTab> {
    const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
      background: true,
    });
    return (await PageTab.open(wire, targetId)).hide();
  }

  private static same(a: string, b: string): boolean {
    const plain = (raw: string) => raw.replace(/#.*$/, '').replace(/\/$/, '');
    return plain(a) === plain(b);
  }
}
