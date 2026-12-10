import { EventStream, type StreamEvent } from '../../../apps/server/src/plugin-api';
import type { BrowserScreenGateway } from './screen.gateway';
import type { Cast, CastFit } from './screen-cast';
import type { ScreenCastGateway } from './screen-cast.gateway';
import type { ScreenTab } from './views';

// 콘솔의 서버 브라우저 화면을 SSE 하나로 (2026-11-29 "서버 브라우저 반응이 너무 느린데"): 긴 물음은 그림마다
// 답 → 0.1초 쉼 → 다시 묻기의 왕복이 있었다. 이제 Chrome이 그림을 보내면 바로 내보낸다.
// 받는 쪽이 앞의 그림을 가져갔을 때만 다음을 고른다(EventStream): 느린 연결에서는 밀린 그림을 버리고 가장 새 그림만 간다.
// 사건: tabs { tabs, tab, followed } (처음과 탭 목록 · 제목 · 주소가 바뀔 때, 고른 탭이 닫히면 맨 앞 탭으로.
//       followed: Chrome의 앞 탭이 바뀌어 옮겼으면 그 탭 id, 아니면 null),
//       frame { tab, seq, image, width, height, heldMs, chromeMs, skipped } (heldMs: 서버가 받고 내보내기까지,
//       chromeMs: Chrome이 그리고 서버가 받기까지, skipped: 느려서 건너뛴 그림 수 — 콘솔의 반응 속도 표시에만 쓴다),
//       chooser { tab, id, multiple } (2026-12-10: 사람이 누른 파일 칸이 파일을 기다림, 끝나면 id null. screen-files.ts)
// 그림은 메모리의 마지막 하나에서 바로 보내고 어디에도 남기지 않는다.
//
// 앞 탭 따라가기 (2026-12-05 "탭이 잘 안따라가네", 브라우저가 중심 B1): 콘솔 화면은 Chrome에서 지금 앞에 있는 탭을 보여 준다.
// 사람이 Chrome에서 탭을 바꿨든, 페이지가 새 탭을 열었든(target=_blank · window.open), AI가 열었든 같다.
// /json/list는 마지막으로 앞에 온 차례(가장 최근이 앞)라 목록의 맨 앞이 앞 탭이다. 앞 탭이 바뀔 때만 옮긴다:
// 콘솔에서 탭을 고르면 그 탭을 앞으로 올리므로(activate) 앞 탭과 보는 탭이 같아지고, 고른 탭으로 막 열었을 때
// 아직 앞이 바뀌지 않은 첫 목록에서는 옮기지 않는다. 아직 빈 탭(about:blank)은 주소가 생길 때까지 기다린다.
// 전에는 새로 생긴 탭만 따라가고, 관리자가 3분 안에 화면을 만졌으면 옮기지 않았다(2026-11-30). 그래서 Chrome에서 바꾼 탭을
// 놓치고 만진 뒤에는 따라가지 않아 지웠다. 승인 카드(로그인 탭에 묶임)는 follow 없이 연다.

export class ScreenStream extends EventStream {
  /** 탭 목록을 다시 보는 간격 (주소 · 제목이 바뀌거나 탭이 닫혔는지) */
  private static readonly TABS_MS = 1_000;
  /** 아직 주소가 없는 새 탭 (따라갈 때까지 기다린다) */
  private static readonly BLANK = new Set(['', 'about:blank']);

  private opened = false;
  private tabsAt = 0;
  private tabsText = '';
  /** 보낸 마지막 그림의 연결과 번호 (다시 붙으면 번호가 1부터라 연결도 본다) */
  private cast: Cast | null = null;
  private sent = 0;
  /** 보낸 마지막 파일 고르기 번호 (0이면 없음을 보냈거나 아직 보내지 않음) */
  private chooserSent = 0;
  /** 마지막으로 본 Chrome의 앞 탭. undefined면 아직 목록을 보지 않았다 */
  private front: string | null | undefined = undefined;

  constructor(
    private readonly screen: BrowserScreenGateway,
    private readonly casts: ScreenCastGateway,
    /** 고른 탭. 없으면 맨 앞 탭 (첫 tabs 사건에서 정한다) */
    private tab: string | null,
    private readonly fit: CastFit,
    /** Chrome의 앞 탭을 따라가는가 (콘솔의 화면. 승인 카드는 아님) */
    private readonly follow = false,
  ) {
    super();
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
      const chooser = cast.chooser;
      if ((chooser?.id ?? 0) !== this.chooserSent) {
        this.chooserSent = chooser?.id ?? 0;
        return {
          event: 'chooser',
          data: { tab, id: chooser?.id ?? null, multiple: chooser?.multiple ?? false },
        };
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
   * follow면 Chrome의 앞 탭이 바뀔 때 그 탭으로 옮긴다
   */
  private async tabsIfChanged(): Promise<StreamEvent | null> {
    if (Date.now() - this.tabsAt < ScreenStream.TABS_MS) return null;
    this.tabsAt = Date.now();
    const picked: { tabs: ScreenTab[]; tab: string } = await this.screen.pick(this.tab);
    const moved = this.frontMoved(picked.tabs);
    const followed = moved !== null && moved !== this.tab ? moved : null;
    if (followed) picked.tab = followed;
    if (picked.tab !== this.tab) {
      this.leave();
      this.tab = picked.tab;
      this.cast = null;
    }
    const text = JSON.stringify(picked);
    if (text === this.tabsText && !followed) return null;
    this.tabsText = text;
    return { event: 'tabs', data: { ...picked, followed } };
  }

  /** 앞 탭이 바뀌었으면 새 앞 탭. 처음 목록 · 그대로 · 빈 탭 · follow가 아니면 null */
  private frontMoved(tabs: readonly ScreenTab[]): string | null {
    const first = tabs[0];
    if (!first || ScreenStream.BLANK.has(first.url)) return null;
    const before = this.front;
    this.front = first.id;
    if (before === undefined || before === first.id || !this.follow) return null;
    return first.id;
  }

  /** 보던 탭을 떠난다 (그 탭의 크기 · 화질에서 이 흘려보내기를 뺀다) */
  private leave(): void {
    if (this.tab !== null) this.casts.release(this.tab, this);
  }
}
