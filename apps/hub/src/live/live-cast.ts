import type { Json } from './cdp-shapes';

/** 앱의 화면으로 가는 한 장. at은 Moda가 방금 누른 자리 */
export interface LiveFrame {
  readonly n: number;
  readonly jpeg: string;
  readonly width: number;
  readonly height: number;
  readonly at: { readonly x: number; readonly y: number } | null;
}

/** 누른 자리를 보이는 시간 */
const POINT_MS = 900;
/** 그렸다는 답이 이만큼 없으면 한 장 더 보내 본다 (화면이 새로 그려졌을 수 있다) */
const LOST_MS = 2000;

// 탭의 모습을 앱에 흘려보낸다 (docs/허브.md 5d-10장). 앱이 그렸다고 답해야 다음 장을 받는다: 느린 창에 쌓이지 않고,
// 보지 않는 동안에는 찍지 않는다
export class LiveCast {
  private on = false;
  private box = { width: 1280, height: 800 };
  private scale = 1;
  private n = 0;
  private waiting: { readonly n: number; readonly ack: unknown } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private point: { readonly x: number; readonly y: number; readonly at: number } | null = null;

  constructor(
    private readonly send: (method: string, params: Json) => Promise<unknown>,
    private readonly show: (frame: LiveFrame) => void,
  ) {}

  watch(on: boolean): void {
    if (this.on === on) return;
    this.on = on;
    if (on) this.begin();
    else this.stop();
  }

  /** 크기가 바뀌었다 */
  async again(box: { readonly width: number; readonly height: number }, scale: number) {
    this.box = { ...box };
    this.scale = scale;
    if (!this.on) return;
    await this.send('Page.stopScreencast', {}).catch(() => {});
    this.begin();
  }

  stop(): void {
    this.on = false;
    this.settle();
    void this.send('Page.stopScreencast', {}).catch(() => {});
  }

  pointed(x: number, y: number): void {
    this.point = { x, y, at: Date.now() };
  }

  /** Page.screencastFrame */
  took(p: Json): void {
    if (!this.on) return;
    this.settle();
    const { point } = this;
    const n = ++this.n;
    this.waiting = { n, ack: p.sessionId };
    this.timer = setTimeout(() => this.drawn(n), LOST_MS);
    this.timer.unref?.();
    this.show({
      n,
      jpeg: String(p.data),
      ...this.box,
      at: point && Date.now() - point.at < POINT_MS ? { x: point.x, y: point.y } : null,
    });
  }

  /** 앱이 그렸다 */
  drawn(n: number): void {
    if (this.waiting?.n === n) this.settle();
  }

  private begin(): void {
    void this.send('Page.startScreencast', {
      ...{ format: 'jpeg', quality: 60 },
      maxWidth: this.box.width * this.scale,
      maxHeight: this.box.height * this.scale,
    }).catch(() => {});
  }

  /** 받았다고 Chrome에 답한다: 그래야 다음 장이 온다 */
  private settle(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { waiting } = this;
    this.waiting = null;
    if (waiting)
      void this.send('Page.screencastFrameAck', { sessionId: waiting.ack }).catch(() => {});
  }
}
