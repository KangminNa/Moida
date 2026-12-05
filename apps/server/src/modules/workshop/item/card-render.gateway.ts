import { Conflict, ExternalFailure } from '../../platform';
import { type Send, ServerBrowserGateway } from '../server-browser.gateway';

/** 찍을 카드뉴스 템플릿 버전 (W4a의 card 버전) */
export interface CardFrame {
  readonly html: string;
  readonly css: string;
  readonly width: number;
  readonly height: number;
}

/** 장 하나의 슬롯 값: 글자는 text, 그림은 data: 주소 */
export type CardSlots = Readonly<Record<string, { text: string } | { image: string }>>;

// 카드뉴스 찍기 (작업장 W4b, docs/작업장.md 15.2). AI 없이 서버가 서버 브라우저에서 장마다 PNG를 찍는다.
// 찍을 때마다 새 브라우저 컨텍스트(쿠키 · 로그인 없음)를 열고 버린다. 페이지는 바깥으로 나가지 못한다:
// 네트워크를 끊고(오프라인), CSP로 스크립트 · 바깥 주소를 막아 data: · 인라인 스타일만 남긴다.
// 슬롯은 CDP의 식으로 채운다 (글자는 textContent, 그림은 src · 배경). 한 프로세스에서 하나씩 줄을 세운다
export class CardRenderGateway extends ServerBrowserGateway {
  /** 장 하나를 찍는 한도 */
  private static readonly PAGE_MS = 10_000;
  /** 줄에서 기다리는 한도 */
  private static readonly QUEUE_MS = 60_000;
  /** PNG 한 장 */
  static readonly PNG_MAX = 5 * 1024 * 1024;
  private static readonly CSP =
    "default-src 'none'; script-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline' data:";
  protected override readonly timeoutMs = 20 * 12_000;
  /** 앞 사람의 찍기가 끝나면 풀리는 약속 */
  private tail: Promise<void> = Promise.resolve();

  /** 장마다 PNG. 서버 브라우저가 없으면 502 browser_off, 줄이 막히면 409 card_busy */
  async render(frame: CardFrame, cards: readonly CardSlots[]): Promise<Buffer[]> {
    if (!(await this.reachable()))
      throw new ExternalFailure('서버 브라우저를 켜야 카드뉴스를 찍어요').because('browser_off');
    const before = this.tail;
    let release = () => {};
    this.tail = new Promise((done) => {
      release = done;
    });
    let timer: NodeJS.Timeout | undefined;
    const turn = await Promise.race([
      before.then(() => true),
      new Promise<boolean>((done) => {
        timer = setTimeout(() => done(false), CardRenderGateway.QUEUE_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (!turn) {
      // 내 자리는 앞 사람이 끝날 때 넘긴다
      void before.then(release);
      throw new Conflict('카드뉴스를 찍는 줄이 길어요. 잠시 뒤 다시 해 주세요').because(
        'card_busy',
      );
    }
    try {
      return await this.call((signal) =>
        this.browser(signal, (send) => this.shoot(send, frame, cards)),
      );
    } catch (error) {
      if (error instanceof ExternalFailure)
        throw new ExternalFailure('카드뉴스를 찍지 못했어요').because('card_render');
      throw error;
    } finally {
      release();
    }
  }

  private async shoot(
    send: Send,
    frame: CardFrame,
    cards: readonly CardSlots[],
  ): Promise<Buffer[]> {
    const { browserContextId } = await send('Target.createBrowserContext', {
      disposeOnDetach: true,
    });
    try {
      const { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
        browserContextId,
      });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const tab = (method: string, params: Record<string, unknown> = {}) =>
        send(method, params, String(sessionId));
      await tab('Network.enable');
      await tab('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
      await tab('Network.setBlockedURLs', {
        urls: ['http://*', 'https://*', 'ws://*', 'wss://*', 'file://*'],
      });
      await tab('Emulation.setDeviceMetricsOverride', {
        width: frame.width,
        height: frame.height,
        deviceScaleFactor: 1,
        mobile: false,
      });
      const tree = (await tab('Page.getFrameTree')) as { frameTree?: { frame?: { id?: string } } };
      const frameId = String(tree.frameTree?.frame?.id ?? '');
      const shots: Buffer[] = [];
      for (const slots of cards) {
        await tab('Page.setDocumentContent', { frameId, html: CardRenderGateway.page(frame) });
        await CardRenderGateway.fill(tab, slots);
        const { data } = await tab('Page.captureScreenshot', {
          format: 'png',
          clip: { x: 0, y: 0, width: frame.width, height: frame.height, scale: 1 },
        });
        const png = Buffer.from(String(data ?? ''), 'base64');
        if (png.length === 0 || png.length > CardRenderGateway.PNG_MAX)
          throw new ExternalFailure('장 하나가 비었거나 5MB를 넘어요');
        shots.push(png);
      }
      return shots;
    } finally {
      await send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    }
  }

  /** 템플릿 버전을 문서 하나로: CSP · 크기 · CSS · HTML */
  private static page(frame: CardFrame): string {
    const style = frame.css.replace(/<\/style/gi, '<\\/style');
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CardRenderGateway.CSP}">
<style>html,body{margin:0;width:${frame.width}px;height:${frame.height}px;overflow:hidden}</style>
<style>${style}</style></head><body>${frame.html}</body></html>`;
  }

  /** 슬롯을 채우고 글꼴 · 그림이 그려질 때까지 기다린다 (장 하나의 한도 안에서) */
  private static async fill(
    tab: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>,
    slots: CardSlots,
  ): Promise<void> {
    const expression = `((slots) => {
      for (const [name, value] of Object.entries(slots)) {
        for (const el of document.querySelectorAll('[data-slot="' + CSS.escape(name) + '"]')) {
          if ('image' in value) {
            if (el.tagName === 'IMG') el.setAttribute('src', value.image);
            else el.style.backgroundImage = 'url("' + value.image + '")';
          } else el.textContent = value.text;
        }
      }
      const images = [...document.images].map((i) => i.decode().catch(() => undefined));
      return Promise.all([document.fonts.ready, ...images]).then(() => true);
    })(${JSON.stringify(slots)})`;
    let timer: NodeJS.Timeout | undefined;
    const out = await Promise.race([
      tab('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      new Promise<never>((_, no) => {
        timer = setTimeout(
          () => no(new ExternalFailure('장 하나를 찍는 데 너무 오래 걸려요')),
          CardRenderGateway.PAGE_MS,
        );
      }),
    ]).finally(() => clearTimeout(timer));
    if (out.exceptionDetails) throw new ExternalFailure('슬롯을 채우지 못했어요');
  }
}
