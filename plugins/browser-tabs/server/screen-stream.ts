import { EventStream, type StreamEvent } from '../../../apps/server/src/plugin-api';
import type { BrowserScreenGateway, ScreenTab } from './screen.gateway';
import type { Cast, CastFit } from './screen-cast';
import type { ScreenCastGateway } from './screen-cast.gateway';

// 콘솔의 서버 브라우저 화면을 SSE 하나로 (2026-11-29 "서버 브라우저 반응이 너무 느린데"): 긴 물음은 그림마다
// 답 → 0.1초 쉼 → 다시 묻기의 왕복이 있었다. 이제 Chrome이 그림을 보내면 바로 내보낸다.
// 받는 쪽이 앞의 그림을 가져갔을 때만 다음을 고른다(EventStream): 느린 연결에서는 밀린 그림을 버리고 가장 새 그림만 간다.
// 사건: tabs { tabs, tab } (처음과 탭 목록 · 제목 · 주소가 바뀔 때, 고른 탭이 닫히면 맨 앞 탭으로),
//       frame { tab, seq, image, width, height, heldMs, chromeMs, skipped } (heldMs: 서버가 받고 내보내기까지,
//       chromeMs: Chrome이 그리고 서버가 받기까지, skipped: 느려서 건너뛴 그림 수 — 콘솔의 반응 속도 표시에만 쓴다)
// 그림은 메모리의 마지막 하나에서 바로 보내고 어디에도 남기지 않는다.

export class ScreenStream extends EventStream {
  /** 탭 목록을 다시 보는 간격 (주소 · 제목이 바뀌거나 탭이 닫혔는지) */
  private static readonly TABS_MS = 1_000;

  private opened = false;
  private tabsAt = 0;
  private tabsText = '';
  /** 보낸 마지막 그림의 연결과 번호 (다시 붙으면 번호가 1부터라 연결도 본다) */
  private cast: Cast | null = null;
  private sent = 0;

  constructor(
    private readonly screen: BrowserScreenGateway,
    private readonly casts: ScreenCastGateway,
    /** 고른 탭. 없으면 맨 앞 탭 (첫 tabs 사건에서 정한다) */
    private tab: string | null,
    private readonly fit: CastFit,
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

  /** 1초에 한 번 탭 목록을 보고, 바뀌었으면 tabs 사건. 고른 탭이 닫혔으면 맨 앞 탭으로 옮긴다 */
  private async tabsIfChanged(): Promise<StreamEvent | null> {
    if (Date.now() - this.tabsAt < ScreenStream.TABS_MS) return null;
    this.tabsAt = Date.now();
    const picked: { tabs: ScreenTab[]; tab: string } = await this.screen.pick(this.tab);
    if (picked.tab !== this.tab) {
      this.leave();
      this.tab = picked.tab;
      this.cast = null;
    }
    const text = JSON.stringify(picked);
    if (text === this.tabsText) return null;
    this.tabsText = text;
    return { event: 'tabs', data: picked };
  }

  /** 보던 탭을 떠난다 (그 탭의 크기 · 화질에서 이 흘려보내기를 뺀다) */
  private leave(): void {
    if (this.tab !== null) this.casts.release(this.tab, this);
  }
}
