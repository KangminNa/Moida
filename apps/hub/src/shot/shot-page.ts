import { HandError } from '../hands';
import type { PageWire } from '../page/page-wire';

/** 찍는 크기 하나 */
export interface ShotSize {
  readonly width: number;
  readonly height: number;
  /** 이보다 긴 페이지는 여기까지 찍는다 */
  readonly tall: number;
  readonly phone: boolean;
}

export const SHOT_SIZES: readonly ShotSize[] = [
  { width: 1280, height: 800, tall: 1600, phone: false },
  { width: 390, height: 844, tall: 1200, phone: true },
];

/** AI 없이 본 것 */
export interface ShotFacts {
  /** 옆으로 넘친 px */
  readonly wide: number;
  /** 페이지의 응답 코드 (모르면 null) */
  readonly status: number | null;
  /** 콘솔 오류 · 못 받은 이 서버의 파일 */
  readonly errors: readonly string[];
  /** 바깥으로 나가려다 막힌 요청 수 */
  readonly blocked: number;
  /** 사진 아래로 페이지가 더 있다 */
  readonly more: boolean;
}

export interface Photo extends ShotFacts {
  readonly width: number;
  readonly height: number;
  readonly jpeg: Buffer;
}

type Json = Readonly<Record<string, unknown>>;

const LOAD_MS = 30_000;
/** 다 받은 뒤 이만큼 조용하면 찍는다 */
const QUIET_MS = 400;
const SETTLE_MS = 6000;
const ERRORS = 5;
const ERROR_MAX = 200;
const JPEG_MAX = 200_000;

const LOOK = `(() => {
  const e = document.documentElement;
  return { at: location.href, wide: e.scrollWidth - e.clientWidth, height: Math.max(e.scrollHeight, e.clientHeight) };
})()`;

/** 브라우저가 밖으로 나가지 않는 곳 */
export const inside = (url: string): boolean => {
  const at = URL.parse(url);
  if (!at) return false;
  if (!/^(https?|wss?):$/.test(at.protocol)) return true;
  return ['localhost', '127.0.0.1', '[::1]'].includes(at.hostname);
};

// 탭 하나로 한 크기를 찍는다 (docs/허브.md 5d-3장). 페이지가 준 값은 모두 자료다: 수로 바꾸고 글은 잘라 쓴다
export class ShotPage {
  private status: number | null = null;
  private readonly errors = new Set<string>();
  private blocked = 0;
  private readonly going = new Map<string, string>();
  private quietSince = Date.now();
  private loaded = false;

  private constructor(
    private readonly wire: PageWire,
    private readonly session: string,
    private readonly size: ShotSize,
  ) {}

  static async take(
    wire: PageWire,
    url: string,
    size: ShotSize,
    signal: AbortSignal,
  ): Promise<Photo> {
    const { targetId } = await wire.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
    });
    const { sessionId } = await wire.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new ShotPage(wire, sessionId, size);
    const deaf = wire.listen(sessionId, (method, params) => page.heard(method, params));
    try {
      return await page.shoot(url, signal);
    } finally {
      deaf();
      await wire.send('Target.closeTarget', { targetId }).catch(() => {});
    }
  }

  private send<T = Json>(method: string, params: Json = {}): Promise<T> {
    return this.wire.send<T>(method, params, this.session);
  }

  private async shoot(url: string, signal: AbortSignal): Promise<Photo> {
    const { width, height, phone, tall } = this.size;
    await Promise.all(['Page', 'Runtime', 'Log', 'Network'].map((d) => this.send(`${d}.enable`)));
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: phone ? 2 : 1,
      mobile: phone,
    });
    if (phone) await this.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await this.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
    });
    const { errorText } = await this.send<{ errorText?: string }>('Page.navigate', { url });
    if (errorText) throw new HandError('not_found', `페이지가 열리지 않았어요 (${errorText})`);
    await this.settle(signal);
    const seen = await this.send<{ result?: { value?: Json } }>('Runtime.evaluate', {
      expression: LOOK,
      returnByValue: true,
    });
    // 다른 주소로 옮겨 가는 페이지는 이 작업의 화면이 아니다 (같은 컴퓨터의 다른 서버일 수 있다)
    const at = URL.parse(String(seen.result?.value?.at));
    if (!at || !inside(at.href) || at.port !== new URL(url).port)
      throw new HandError('out_of_scope', '개발 서버 밖의 주소로 옮겨 가는 페이지라 찍지 않았어요');
    const long = Number(seen.result?.value?.height) || height;
    const shown = Math.max(height, Math.min(tall, long));
    let jpeg = await this.capture(shown, 78);
    if (jpeg.length > JPEG_MAX) jpeg = await this.capture(shown, 50);
    return {
      width,
      height: shown,
      jpeg,
      wide: Math.min(100_000, Math.max(0, Math.round(Number(seen.result?.value?.wide) || 0))),
      status: this.status,
      errors: [...this.errors],
      blocked: this.blocked,
      more: long > shown,
    };
  }

  private async capture(height: number, quality: number): Promise<Buffer> {
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: this.size.width, height, scale: 1 },
    });
    return Buffer.from(data, 'base64');
  }

  /** 다 열리고 조용해질 때까지. 끝없이 받는 페이지는 기다리지 않고 지금 모습을 찍는다 */
  private async settle(signal: AbortSignal): Promise<void> {
    const start = Date.now();
    while (!this.loaded && Date.now() - start < LOAD_MS) await pause(signal);
    if (!this.loaded) this.note('30초 안에 다 열리지 않았어요');
    const from = Date.now();
    this.quietSince = Math.max(this.quietSince, from);
    while (Date.now() - from < SETTLE_MS) {
      if (this.going.size === 0 && Date.now() - this.quietSince >= QUIET_MS) return;
      await pause(signal);
    }
  }

  private heard(method: string, p: Json): void {
    switch (method) {
      case 'Page.loadEventFired':
        this.loaded = true;
        return;
      case 'Page.javascriptDialogOpening':
        void this.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
        return;
      case 'Network.requestWillBeSent':
        if (p.type !== 'EventSource')
          this.going.set(String(p.requestId), String((p.request as Json | undefined)?.url));
        return;
      case 'Network.responseReceived':
        if (p.type === 'Document' && this.status === null)
          this.status = Number((p.response as Json | undefined)?.status) || null;
        return;
      case 'Network.loadingFinished':
        this.done(p);
        return;
      case 'Network.loadingFailed':
        if (!inside(this.going.get(String(p.requestId)) ?? '')) this.blocked += 1;
        this.done(p);
        return;
      case 'Runtime.consoleAPICalled':
        if (p.type === 'error') this.note(said(p.args));
        return;
      case 'Runtime.exceptionThrown': {
        const d = p.exceptionDetails as { text?: string; exception?: Json } | undefined;
        this.note(String(d?.exception?.description ?? d?.text ?? '스크립트 오류'));
        return;
      }
      case 'Log.entryAdded': {
        const e = p.entry as { level?: string; text?: string; url?: string } | undefined;
        if (e?.level === 'error' && inside(e.url ?? 'about:blank'))
          this.note(`${e.text ?? ''} ${URL.parse(e.url ?? '')?.pathname ?? ''}`);
      }
    }
  }

  private done(p: Json): void {
    this.going.delete(String(p.requestId));
    this.quietSince = Date.now();
  }

  private note(text: string): void {
    const line = text.replace(/\s+/g, ' ').trim().slice(0, ERROR_MAX);
    if (line && this.errors.size < ERRORS) this.errors.add(line);
  }
}

function said(args: unknown): string {
  if (!Array.isArray(args)) return '';
  return args
    .map((a: { value?: unknown; description?: unknown }) => String(a.value ?? a.description ?? ''))
    .join(' ');
}

async function pause(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise((r) => setTimeout(r, 50));
}
