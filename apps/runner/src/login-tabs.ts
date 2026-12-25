import { pause } from './backoff';
import type { BrowserHost } from './browser-host';
import type { BrowserPages, BrowserTab } from './browser-page';
import { OriginRule } from './origin-rule';

// 로그인하는 탭 (2026-12-25). 비밀번호는 AI가 닿은 적 없는 탭에만 넣는다: AI가 보던 로그인 화면에는 스크립트가 심겨 있을 수 있고,
// 일이 끝나 관문이 닫힌 뒤 넣은 값을 읽어 내보낼 수 있다. 그래서 러너가 로그인된 프로필에 새 탭을 열고 그 탭(과 그 탭이 연
// 간편 로그인 창)만 여기에 적어 둔다. 카드의 값도 · 사람이 화면에서 하는 로그인도 이 탭에서 한다. 프로필에서 로그인하므로 쿠키를
// 옮길 일이 없고, AI가 일의 컨텍스트에 심은 쿠키가 프로필로 넘어가는 길도 없다.
// AI가 넘겨받은 탭("이 화면에서 해 줘")은 목록에서 뺀다.
export class LoginTabs {
  /** 로그인 화면이 그려지기를 기다리는 시간 */
  private static readonly OPEN_MS = 2_000;
  private readonly ids = new Set<string>();

  constructor(private readonly host: BrowserHost) {}

  /** 로그인 화면의 탭: 전에 연 로그인 탭이 그 출처에 있으면 그것, 없으면 새 탭 */
  async at(
    pages: BrowserPages,
    url: string,
    origins: readonly string[],
    signal: AbortSignal,
  ): Promise<BrowserTab> {
    const mine = await this.open(pages, signal);
    const found =
      mine.find((t) => t.url === url) ?? mine.find((t) => OriginRule.allows(origins, t.url));
    return found ?? this.fresh(pages, url, signal);
  }

  async fresh(pages: BrowserPages, url: string, signal: AbortSignal): Promise<BrowserTab> {
    const id = await this.host.openTab(url);
    this.ids.add(id);
    await pause(LoginTabs.OPEN_MS, signal);
    const tab = (await pages.tabs(signal)).find((t) => t.id === id);
    if (!tab) throw new Error('로그인 화면을 열지 못했어요');
    return tab;
  }

  /** 열려 있는 로그인 탭: 러너가 연 것과, 거기서 열린 창 */
  async open(pages: BrowserPages, signal: AbortSignal): Promise<BrowserTab[]> {
    if (this.ids.size === 0) return [];
    const targets = await this.host.targets();
    for (const id of [...this.ids])
      if (!targets.some((t) => t.targetId === id)) {
        // 닫힌 로그인 탭이 연 창은 남아 있을 수 있다: 먼저 물려주고 뺀다
        for (const t of targets) if (t.openerId === id && t.targetId) this.ids.add(t.targetId);
        this.ids.delete(id);
      }
    for (let grew = true; grew; ) {
      grew = false;
      for (const { targetId, openerId } of targets)
        if (targetId && openerId && this.ids.has(openerId) && !this.ids.has(targetId)) {
          this.ids.add(targetId);
          grew = true;
        }
    }
    return (await pages.tabs(signal)).filter((t) => this.ids.has(t.id));
  }

  /** AI가 이 탭을 쓰게 됐다: 다시는 로그인에 쓰지 않는다 */
  forget(id: string): void {
    this.ids.delete(id);
  }
}
