import { BaseGateway } from '../../../apps/server/src/plugin-api';
import type { BrowserScreenGateway } from './screen.gateway';
import { type ScreenAction, ScreenActions } from './screen-actions';
import { Cast, type CastFit, type CastFrame } from './screen-cast';
import { type FilesResult, type FilesStep, ScreenFiles } from './screen-files';

// 서버 브라우저 화면 흘려보내기 (2026-11-26 "브라우저가 끊기듯이 동작"): 1초마다 그림을 새로 찍던 것을
// 탭에 오래 붙어(웹소켓 하나, screen-cast.ts의 Cast) Chrome이 화면이 바뀔 때마다 보내는 그림을 받아 두는 것으로 바꿨다.
// 콘솔은 SSE로 그림을 받는다 (2026-11-29, screen-stream.ts). 열리지 않으면 "이 번호보다 새 그림"을 묻는다(GET screen?after=).
// 그림은 보는 쪽의 폭에 맞춰 줄인다 (fitOf). 클릭 · 글자도 같은 연결로 보내 매번 붙고 떼는 시간이 없다.
// 아무도 보지 않으면 30초 뒤 떼고 흘려보내기를 멈춘다.

export class ScreenCastGateway extends BaseGateway {
  /** 화면이 그대로일 때의 화질 (넓은 화면) · 좁거나 느린 쪽의 화질 */
  private static readonly QUALITY = 60;
  private static readonly QUALITY_LOW = 50;
  /** 그림의 긴 변 (기기 픽셀): 이 사이로, 160씩 끊어서 (창 크기를 조금 바꿀 때마다 다시 시작하지 않게) */
  private static readonly SIZE_MIN = 640;
  private static readonly SIZE_MAX = 1600;
  private static readonly SIZE_STEP = 160;
  /** 이 폭(기기 픽셀) 이하는 좁은 화면으로 본다 */
  private static readonly NARROW = 960;
  /** 새 그림을 기다리는 가장 긴 시간. 화면이 그대로면 이만큼 뒤에 "그대로"로 답한다 */
  static readonly WAIT_MS = 5_000;
  /** 긴 물음이 원한 크기를 기억하는 시간 */
  private static readonly POLL_WANT_MS = 15_000;
  /** 흘려보내기를 시작하고 첫 그림을 기다리는 시간 (지나면 한 번 찍는다) */
  private static readonly FIRST_MS = 1_200;
  /** 아무도 묻지 않으면 떼는 시간 */
  private static readonly IDLE_MS = 30_000;
  /** 함께 붙어 있을 탭 수 (콘솔 화면 · 승인 카드 몇 개) */
  private static readonly CASTS_MAX = 3;
  /** 긴 물음끼리 원하는 것을 하나로 적는 열쇠 */
  private static readonly POLL = Symbol('poll');

  protected readonly name = '서버 브라우저 화면';
  protected override readonly timeoutMs = 8_000;
  private readonly casts = new Map<string, Promise<Cast>>();

  constructor(private readonly screen: BrowserScreenGateway) {
    super();
    setInterval(() => this.sweep(), 5_000).unref();
  }

  /**
   * 보는 쪽에 맞춘 크기 · 화질. width는 그림이 그려질 폭(기기 픽셀, CSS 폭 × devicePixelRatio), 모르면 null(가장 크게).
   * slow면(느린 연결) 화질을 낮춘다
   */
  static fitOf(width: number | null, slow: boolean): CastFit {
    const g = ScreenCastGateway;
    if (width === null) return { size: g.SIZE_MAX, quality: slow ? g.QUALITY_LOW : g.QUALITY };
    const stepped = Math.ceil(width / g.SIZE_STEP) * g.SIZE_STEP;
    const size = Math.min(g.SIZE_MAX, Math.max(g.SIZE_MIN, stepped));
    return { size, quality: slow || size <= g.NARROW ? g.QUALITY_LOW : g.QUALITY };
  }

  /**
   * 탭의 그림 가운데 after보다 새 것. 없으면 waitMs까지 기다리고, 그래도 없으면 null (화면이 그대로).
   * after가 0이면 붙은 뒤 첫 그림을 기다린다
   */
  async frame(
    tab: string,
    after: number,
    waitMs: number,
    fit?: CastFit,
  ): Promise<CastFrame | null> {
    const wanted = fit ?? ScreenCastGateway.fitOf(null, false);
    const cast = await this.cast(tab, wanted);
    cast.want(ScreenCastGateway.POLL, wanted, Date.now() + ScreenCastGateway.POLL_WANT_MS);
    await cast.waitNewer(after, Math.min(waitMs, ScreenCastGateway.WAIT_MS));
    cast.usedAt = Date.now();
    const frame = cast.frame;
    return frame && frame.seq > after ? frame : null;
  }

  /** 흘려보내기 하나(viewer)가 그 탭에 붙는다: 원하는 크기를 적고, 떼이지 않게 쓴 때를 새로 한다. 끊겼으면 다시 붙는다 */
  async attach(tab: string, viewer: object, fit: CastFit): Promise<Cast> {
    const cast = await this.cast(tab, fit);
    cast.usedAt = Date.now();
    cast.want(viewer, fit, Number.POSITIVE_INFINITY);
    return cast;
  }

  /** 흘려보내기 하나가 그 탭을 떠났다 */
  release(tab: string, viewer: object): void {
    void this.casts.get(tab)?.then(
      (cast) => cast.unwant(viewer),
      () => undefined,
    );
  }

  /**
   * 동작을 보낸다: 그 탭에 붙어 있으면 같은 연결로(빠르다), 아니면 한 번 붙어서.
   * 탭 열고 닫기는 탭 밖의 일이라 BrowserScreenGateway로 (새 탭이면 그 id를 돌려준다, 콘솔이 그 탭으로 옮긴다)
   */
  async control(tab: string, action: ScreenAction): Promise<string | null> {
    if (action.type === 'newTab') return this.screen.openTab(action.url);
    if (action.type === 'closeTab') {
      await this.screen.closeTab(tab);
      return null;
    }
    const live = this.casts.get(tab);
    const cast = live ? await live.catch(() => null) : null;
    if (!cast || cast.closed) await this.screen.control(tab, action);
    else {
      cast.usedAt = Date.now();
      await this.call(() => ScreenActions.act(cast.send, action));
    }
    return null;
  }

  /**
   * 그 탭의 파일 고르기(chooser 번호)에 한 걸음을 보낸다 (2026-12-10, screen-files.ts). 붙은 연결이 없거나 번호가 다르면
   * (넣음 · 그만둠 · 페이지가 바뀜) null. 다 넣었거나 그만뒀거나 한도를 넘으면 그 파일 고르기를 끝낸다
   */
  async putFiles(tab: string, chooser: number, step: FilesStep): Promise<FilesResult | null> {
    const live = this.casts.get(tab);
    const cast = live ? await live.catch(() => null) : null;
    const held = cast && !cast.closed ? cast.chooser : null;
    if (!cast || held?.id !== chooser) return null;
    cast.usedAt = Date.now();
    try {
      const result = await this.call(() => ScreenFiles.apply(cast.send, held, step));
      if (!result.ok || step.step !== 'part') cast.dropChooser(chooser);
      return result;
    } catch (error) {
      // 칸이 사라졌으면 다시 누르게 한다 (같은 번호로 다시 보내지 않게)
      cast.dropChooser(chooser);
      throw error;
    }
  }

  /** 그 탭에 붙은 연결. 없거나 끊겼으면 새로 붙는다 (같은 탭을 함께 물으면 하나만 붙는다) */
  private async cast(tab: string, fit: CastFit): Promise<Cast> {
    const live = this.casts.get(tab);
    const ready = live ? await live.catch(() => null) : null;
    if (ready && !ready.closed) return ready;
    if (live && this.casts.get(tab) === live) this.casts.delete(tab);
    const other = this.casts.get(tab);
    if (other) return other;
    const opening = this.call(async (signal) => {
      const base = await this.screen.address();
      const url = `ws://${base}/devtools/page/${tab}`;
      return Cast.open(url, fit, ScreenCastGateway.FIRST_MS, signal);
    });
    this.casts.set(tab, opening);
    opening.catch(() => {
      if (this.casts.get(tab) === opening) this.casts.delete(tab);
    });
    this.trim();
    return opening;
  }

  /** 끊긴 연결과 오래 묻지 않은 연결을 뗀다 */
  private sweep(): void {
    const now = Date.now();
    for (const [tab, opening] of this.casts)
      void opening.then(
        (cast) => {
          if (!cast.closed && now - cast.usedAt < ScreenCastGateway.IDLE_MS) return;
          cast.close();
          if (this.casts.get(tab) === opening) this.casts.delete(tab);
        },
        () => undefined,
      );
  }

  /** 붙은 탭이 너무 많으면 가장 먼저 붙은 것부터 뗀다 */
  private trim(): void {
    while (this.casts.size > ScreenCastGateway.CASTS_MAX) {
      const [oldest] = this.casts.keys();
      if (oldest === undefined) return;
      const opening = this.casts.get(oldest);
      this.casts.delete(oldest);
      void opening?.then(
        (cast) => cast.close(),
        () => undefined,
      );
    }
  }
}
