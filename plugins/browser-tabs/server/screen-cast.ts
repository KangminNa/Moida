import type { Send } from './screen-actions';

// 탭 하나에 오래 붙은 연결 (2026-11-26 흘려보내기, ScreenCastGateway가 쓴다): Chrome이 화면이 바뀔 때마다 보내는 그림
// (Page.startScreencast)을 받아 메모리에 마지막 하나만 들고, 새 그림을 기다리는 쪽을 깨운다. 클릭 · 글자도 이 연결로 보낸다.
// 보는 쪽에 맞추기 (2026-11-29): 보는 쪽마다 원하는 크기 · 화질(CastFit)을 적고, 그 가운데 가장 큰 것으로 흘려보내기를 다시 시작한다.
// 그림 · 입력한 글자는 메모리의 마지막 그림 하나 말고는 어디에도 남기지 않는다.

/**
 * 흘려보낸 그림 하나: 번호(새 그림일수록 크다) · JPEG(base64) · 그림이 덮는 화면의 크기(CSS 픽셀, 클릭 좌표의 기준),
 * 서버가 받은 때(at, ms)와 Chrome이 그린 때(shotAt, 모르면 null) — 반응 속도를 재는 데만 쓴다
 */
export type CastFrame = {
  seq: number;
  image: string;
  width: number;
  height: number;
  at: number;
  shotAt: number | null;
};

/** 흘려보낼 그림의 크기(긴 변, 기기 픽셀) · JPEG 화질 */
export type CastFit = { size: number; quality: number };

/**
 * 가로챈 파일 고르기 (2026-12-10, screen-files.ts): 번호(연결이 바뀌어도 겹치지 않게 프로세스에서 하나씩) ·
 * 파일 칸(backendNodeId) · 여러 개를 받는가. 넣거나 그만두거나 페이지가 바뀌면 없어진다
 */
export type ScreenChooser = { id: number; node: number; multiple: boolean };

/** 원하는 것이 이때까지 살아 있다 (긴 물음은 잠깐, 흘려보내기는 끊길 때까지) */
type Want = { fit: CastFit; until: number };

export class Cast {
  /** 흘려보내기가 그림을 주지 않을 때 찍는 간격: 보는 쪽이 있으면 찍자마자 다음을(예전 긴 물음과 같은 빠르기), 없으면 1초 · 찍기 하나의 한도 */
  private static readonly FALLBACK_MS = 120;
  private static readonly IDLE_MS = 1_000;
  private static readonly CAPTURE_MS = 5_000;
  /** 가로챈 파일 고르기 번호 (프로세스 전체에서 늘기만) */
  private static choosers = 0;
  frame: CastFrame | null = null;
  /** 사람이 누른 파일 칸이 파일을 기다린다 (콘솔이 "파일 고르기"를 띄운다) */
  chooser: ScreenChooser | null = null;
  usedAt = Date.now();
  closed = false;
  /** Chrome의 흘려보내기에서 그림을 한 번이라도 받았는가. 못 받는 동안은 찍기로 대신한다 */
  private screencasting = false;
  /** 찍는 중 (겹쳐 찍지 않게) */
  private capturing = false;
  private seq = 0;
  private next = 0;
  private readonly waiting = new Map<
    number,
    { ok: (v: Record<string, unknown>) => void; fail: (e: Error) => void }
  >();
  private readonly wakers = new Set<() => void>();
  private readonly wants = new Map<unknown, Want>();
  /** 다시 시작하기를 차례대로 (겹쳐 멈추고 시작하지 않게) */
  private tuning: Promise<void> = Promise.resolve();

  private constructor(
    private readonly socket: WebSocket,
    private fit: CastFit,
  ) {}

  /** 흘려보내기 설정 (Chrome은 화면보다 크게 늘리지 않는다: 긴 변 상한이 곧 줄이기) */
  static settings(fit: CastFit): object {
    return {
      format: 'jpeg',
      quality: fit.quality,
      maxWidth: fit.size,
      maxHeight: fit.size,
      everyNthFrame: 1,
    };
  }

  /** 붙고 흘려보내기를 시작한다. 시작 뒤 그림이 곧 오지 않으면(가려진 탭 등) 한 번 찍어 둔다 */
  static open(url: string, fit: CastFit, firstMs: number, signal: AbortSignal): Promise<Cast> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const cast = new Cast(socket, fit);
      const giveUp = () => {
        reject(new Error('탭에 붙지 못했어요 (시간이 지났어요)'));
        cast.close();
      };
      signal.addEventListener('abort', giveUp, { once: true });
      socket.onerror = () => reject(new Error('탭에 붙지 못했어요'));
      socket.onclose = () => cast.end(new Error('탭과의 연결이 끊겼어요'));
      socket.onmessage = (event) => cast.receive(String(event.data));
      socket.onopen = () => {
        cast.send('Page.startScreencast', Cast.settings(fit)).then(() => {
          signal.removeEventListener('abort', giveUp);
          resolve(cast);
          setTimeout(() => cast.fallback(), firstMs);
          // 파일 고르기 창을 띄우지 않고 칸을 알려 받는다 (보이지 않는 창이 뜨지 않게). 못 켜도 화면은 그대로 쓴다
          void cast
            .send('Page.enable')
            .then(() => cast.send('Page.setInterceptFileChooserDialog', { enabled: true }))
            .catch(() => undefined);
        }, reject);
      };
    });
  }

  readonly send: Send = (method, params = {}) =>
    new Promise((ok, fail) => {
      if (this.closed) {
        fail(new Error('탭과의 연결이 끊겼어요'));
        return;
      }
      this.next += 1;
      this.waiting.set(this.next, { ok, fail });
      this.socket.send(JSON.stringify({ id: this.next, method, params }));
    });

  /** after보다 새 그림이 오거나 ms가 지나거나 signal이 끝날 때까지 기다린다 */
  waitNewer(after: number, ms: number, signal?: AbortSignal): Promise<void> {
    if ((this.frame?.seq ?? 0) > after || this.closed || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.wakers.delete(wake);
        signal?.removeEventListener('abort', wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.wakers.add(wake);
      signal?.addEventListener('abort', wake, { once: true });
    });
  }

  /** 보는 쪽 하나가 원하는 크기 · 화질을 적는다. 모두의 가장 큰 것이 바뀌면 흘려보내기를 다시 시작한다 */
  want(viewer: unknown, fit: CastFit, until: number): void {
    this.wants.set(viewer, { fit, until });
    this.tune();
  }

  /** 보는 쪽 하나가 떠났다. 남은 쪽이 원하는 것이 더 작으면 줄인다 (아무도 없으면 그대로) */
  unwant(viewer: unknown): void {
    if (this.wants.delete(viewer)) this.tune();
  }

  /** 그 파일 고르기를 끝낸다 (넣음 · 그만둠). 다른 번호면 그대로 */
  dropChooser(id: number): void {
    if (this.chooser?.id !== id) return;
    this.chooser = null;
    this.wake();
  }

  close(): void {
    if (this.closed) return;
    void this.send('Page.stopScreencast').catch(() => undefined);
    this.end(new Error('흘려보내기를 멈췄어요'));
    this.socket.close();
  }

  private tune(): void {
    const now = Date.now();
    let size = 0;
    let quality = 0;
    for (const [viewer, want] of this.wants) {
      if (want.until < now) {
        this.wants.delete(viewer);
        continue;
      }
      size = Math.max(size, want.fit.size);
      quality = Math.max(quality, want.fit.quality);
    }
    if (size === 0 || (size === this.fit.size && quality === this.fit.quality)) return;
    const fit = { size, quality };
    this.fit = fit;
    this.tuning = this.tuning
      .then(async () => {
        await this.send('Page.stopScreencast');
        await this.send('Page.startScreencast', Cast.settings(fit));
      })
      .catch(() => undefined);
  }

  /**
   * 흘려보내기가 그림을 주지 않는 동안(가려진 창 · 창 관리자가 없는 화면 등, 2026-11-29 배포에서 화면이 비었다)
   * 찍어 그림을 둔다 (예전 긴 물음과 같은 길). 보는 쪽이 있으면 앞 찍기가 끝나고 0.12초 뒤 다음을 찍고
   * (1초 간격은 "또 느려졌다", 2026-11-29), 없으면 1초마다. 첫 흘려보내기 그림이 오면 멈춘다
   */
  private fallback(): void {
    if (this.closed || this.screencasting) return;
    if (!this.capturing) {
      this.capturing = true;
      void Promise.race([
        this.capture(),
        new Promise((_, fail) =>
          setTimeout(() => fail(new Error('찍기가 늦어요')), Cast.CAPTURE_MS),
        ),
      ])
        .catch(() => undefined)
        .finally(() => {
          this.capturing = false;
        });
    }
    setTimeout(() => this.fallback(), this.wants.size > 0 ? Cast.FALLBACK_MS : Cast.IDLE_MS);
  }

  /** 지금 보이는 자리를 한 번 찍어 그림으로 둔다 (흘려보내기가 그림을 주지 않을 때, 같은 그림이면 두지 않는다) */
  private async capture(): Promise<void> {
    const metrics = await this.send('Page.getLayoutMetrics');
    const view = metrics.cssVisualViewport as {
      pageX?: number;
      pageY?: number;
      clientWidth: number;
      clientHeight: number;
    };
    const picture = await this.send('Page.captureScreenshot', {
      format: 'jpeg',
      quality: this.fit.quality,
      clip: {
        x: view.pageX ?? 0,
        y: view.pageY ?? 0,
        width: view.clientWidth,
        height: view.clientHeight,
        scale: 1,
      },
    });
    const image = String(picture.data);
    if (this.screencasting || image === this.frame?.image) return;
    this.keep(image, view.clientWidth, view.clientHeight, null);
  }

  private receive(text: string): void {
    const message = JSON.parse(text) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      result?: Record<string, unknown>;
      error?: { message?: string };
    };
    if (message.method === 'Page.screencastFrame' && message.params) {
      const p = message.params;
      const meta = (p.metadata ?? {}) as {
        deviceWidth?: number;
        deviceHeight?: number;
        timestamp?: number;
      };
      // 받았다고 알려야 다음 그림이 온다 (콘솔이 느리면 Chrome도 천천히 보낸다)
      void this.send('Page.screencastFrameAck', { sessionId: p.sessionId }).catch(() => undefined);
      this.screencasting = true;
      const shotAt = typeof meta.timestamp === 'number' ? Math.round(meta.timestamp * 1000) : null;
      this.keep(String(p.data), meta.deviceWidth ?? 0, meta.deviceHeight ?? 0, shotAt);
      return;
    }
    if (message.method === 'Page.fileChooserOpened' && message.params) {
      const node = message.params.backendNodeId;
      if (typeof node !== 'number') return;
      Cast.choosers += 1;
      const multiple = message.params.mode === 'selectMultiple';
      this.chooser = { id: Cast.choosers, node, multiple };
      this.wake();
      return;
    }
    // 맨 위 프레임이 다른 페이지로 가면 칸이 사라진다
    if (message.method === 'Page.frameNavigated' && this.chooser) {
      const frame = message.params?.frame as { parentId?: string } | undefined;
      if (frame && frame.parentId === undefined) {
        this.chooser = null;
        this.wake();
      }
      return;
    }
    const w = message.id === undefined ? undefined : this.waiting.get(message.id);
    if (!w || message.id === undefined) return;
    this.waiting.delete(message.id);
    if (message.error) w.fail(new Error(message.error.message ?? '브라우저가 거절했어요'));
    else w.ok(message.result ?? {});
  }

  private keep(image: string, width: number, height: number, shotAt: number | null): void {
    this.seq += 1;
    this.frame = {
      seq: this.seq,
      image,
      width: Math.round(width),
      height: Math.round(height),
      at: Date.now(),
      shotAt,
    };
    this.wake();
  }

  /** 기다리는 쪽(흘려보내기 · 긴 물음)을 깨운다 */
  private wake(): void {
    for (const wake of [...this.wakers]) wake();
  }

  private end(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const w of this.waiting.values()) w.fail(error);
    this.waiting.clear();
    for (const wake of [...this.wakers]) wake();
  }
}
