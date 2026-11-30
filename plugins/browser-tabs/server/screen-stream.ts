import { EventStream, type StreamEvent } from '../../../apps/server/src/plugin-api';
import type { BrowserScreenGateway, ScreenTab } from './screen.gateway';
import type { Cast, CastFit } from './screen-cast';
import type { ScreenCastGateway } from './screen-cast.gateway';

// 콘솔의 서버 브라우저 화면을 SSE 하나로 (2026-11-29 "서버 브라우저 반응이 너무 느린데"): 긴 물음은 그림마다
// 답 → 0.1초 쉼 → 다시 묻기의 왕복이 있었다. 이제 Chrome이 그림을 보내면 바로 내보낸다.
// 받는 쪽이 앞의 그림을 가져갔을 때만 다음을 고른다(EventStream): 느린 연결에서는 밀린 그림을 버리고 가장 새 그림만 간다.
// 사건: tabs { tabs, tab, followed, opened } (opened: 사람이 조작 중이라 옮기지 않은 새 탭, 2026-11-30) (처음과 탭 목록 · 제목 · 주소가 바뀔 때, 고른 탭이 닫히면 맨 앞 탭으로.
//       followed: 새로 생긴 탭으로 옮겼으면 그 탭 id, 아니면 null),
//       frame { tab, seq, image, width, height, heldMs, chromeMs, skipped } (heldMs: 서버가 받고 내보내기까지,
//       chromeMs: Chrome이 그리고 서버가 받기까지, skipped: 느려서 건너뛴 그림 수 — 콘솔의 반응 속도 표시에만 쓴다)
// 그림은 메모리의 마지막 하나에서 바로 보내고 어디에도 남기지 않는다.
//
// 새 탭 따라가기 (2026-11-29 "탭이 넘어가는데 그 탭을 몰라서"): 보는 중에 페이지가 새 탭을 열면(target=_blank · window.open ·
// AI가 연 탭) 콘솔이 옛 탭에 남아 멈춘 것처럼 보였다. follow면 처음 목록 뒤에 새로 생긴 탭 가운데 가장 최근 것(목록의 앞)으로
// 옮긴다. 아직 빈 탭(about:blank)은 주소가 생길 때까지 기다린다 (세션 지우기가 잠깐 여는 빈 탭 · 막 열린 창).
// 사람이 탭을 고른 직후(PICK_MS)에 생긴 탭은 따라가지 않는다 (고른 탭에서 바로 튕겨 나가지 않게).
// 콘솔 보기만 바꾼다: Chrome의 앞 탭 · 사이트 일 · 붙잡은 클릭은 그대로다. 승인 카드(로그인 탭에 묶임)는 follow 없이 연다.

export class ScreenStream extends EventStream {
  /** 탭 목록을 다시 보는 간격 (주소 · 제목이 바뀌거나 탭이 닫혔는지) */
  private static readonly TABS_MS = 1_000;
  /** 사람이 탭을 고른 뒤 새 탭을 따라가지 않는 동안 */
  static readonly PICK_MS = 2_000;
  /** 아직 주소가 없는 새 탭 (따라갈 때까지 기다린다) */
  private static readonly BLANK = new Set(['', 'about:blank']);

  private opened = false;
  private tabsAt = 0;
  private tabsText = '';
  /** 보낸 마지막 그림의 연결과 번호 (다시 붙으면 번호가 1부터라 연결도 본다) */
  private cast: Cast | null = null;
  private sent = 0;
  /** 이미 본 탭 (처음 목록부터). null이면 아직 목록을 보지 않았다 */
  private known: Set<string> | null = null;
  private readonly startedAt = Date.now();
  /** 사람이 고른 탭으로 열었는가 (고르지 않으면 맨 앞 탭) */
  private readonly picked: boolean;

  constructor(
    private readonly screen: BrowserScreenGateway,
    private readonly casts: ScreenCastGateway,
    /** 고른 탭. 없으면 맨 앞 탭 (첫 tabs 사건에서 정한다) */
    private tab: string | null,
    private readonly fit: CastFit,
    /** 새로 생긴 탭으로 옮기는가 (콘솔의 화면. 승인 카드는 아님) */
    private readonly follow = false,
    /** 사람이 화면을 조작하는 중인가 (그동안은 새 탭으로 옮기지 않고 opened로 알리기만, 2026-11-30) */
    private readonly humanBusy: () => boolean = () => false,
  ) {
    super();
    this.picked = tab !== null;
  }

  protected async next(signal: AbortSignal): Promise<StreamEvent | null> {
    if (!this.opened) {
      this.opened = true;
      signal.addEventListener('abort', () => this.leave(), { once: true });
    }
    for (;;) {
      if (signal.aborted) return null;
      const tabs = await this.tabsIfChanged();
      if (tabs) return tabs;
      const tab = this.tab;
      if (tab === null) throw new Error('열린 탭이 없어요');
      const cast = await this.casts.attach(tab, this, this.fit);
      // 붙는 사이에 끊겼으면 방금 적은 크기를 다시 뺀다
      if (signal.aborted) {
        this.leave();
        return null;
      }
      if (cast !== this.cast) {
        this.cast = cast;
        this.sent = 0;
      }
      const frame = cast.frame;
      if (frame && frame.seq > this.sent) {
        const skipped = this.sent > 0 ? frame.seq - this.sent - 1 : 0;
        this.sent = frame.seq;
        const now = Date.now();
        return {
          event: 'frame',
          data: {
            tab,
            seq: frame.seq,
            image: frame.image,
            width: frame.width,
            height: frame.height,
            heldMs: now - frame.at,
            chromeMs: frame.shotAt === null ? null : Math.max(0, frame.at - frame.shotAt),
            skipped,
          },
        };
      }
      await cast.waitNewer(this.sent, ScreenStream.TABS_MS, signal);
    }
  }

  /**
   * 1초에 한 번 탭 목록을 보고, 바뀌었으면 tabs 사건. 고른 탭이 닫혔으면 맨 앞 탭으로,
   * follow면 새로 생긴 탭으로 옮긴다
   */
  private async tabsIfChanged(): Promise<StreamEvent | null> {
    if (Date.now() - this.tabsAt < ScreenStream.TABS_MS) return null;
    this.tabsAt = Date.now();
    const picked: { tabs: ScreenTab[]; tab: string } = await this.screen.pick(this.tab);
    const fresh = this.newTab(picked.tabs);
    const hold = fresh !== null && this.humanBusy();
    const followed = hold ? null : fresh;
    const opened = hold ? fresh : null;
    if (followed) picked.tab = followed;
    if (picked.tab !== this.tab) {
      this.leave();
      this.tab = picked.tab;
      this.cast = null;
    }
    const text = JSON.stringify(picked);
    if (text === this.tabsText && !followed && !opened) return null;
    this.tabsText = text;
    return { event: 'tabs', data: { ...picked, followed, opened } };
  }

  /** 처음 목록 뒤에 새로 생긴 탭 가운데 옮길 것 (가장 최근 것 하나). 없거나 따라가지 않으면 null */
  private newTab(tabs: readonly ScreenTab[]): string | null {
    const fresh = tabs.filter((t) => !this.known?.has(t.id) && !ScreenStream.BLANK.has(t.url));
    const first = this.known === null;
    this.known ??= new Set();
    for (const t of fresh) this.known.add(t.id);
    if (first || !this.follow || fresh.length === 0) return null;
    // 사람이 고른 탭으로 막 열었으면 그사이 생긴 탭은 본 것으로만 둔다
    if (this.picked && Date.now() - this.startedAt < ScreenStream.PICK_MS) return null;
    return fresh[0]?.id ?? null;
  }

  /** 보던 탭을 떠난다 (그 탭의 크기 · 화질에서 이 흘려보내기를 뺀다) */
  private leave(): void {
    if (this.tab !== null) this.casts.release(this.tab, this);
  }
}
