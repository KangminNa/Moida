import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, chromium, type Page, type Route } from 'playwright-core';
import { HandError } from '../hands';
import { Permits } from '../permits';

// 허브 전용 Chrome 창 하나 (H2, docs/허브.md 10장). 프로필은 그 컴퓨터의 ~/.moida/browser에 따로 두고 창은 늘 보인다.
// 로그인은 사람이 그 창에서 한다 (원칙 8). 첫 브라우저 동작에서 띄우고 그 뒤로는 켜 둔다.
// 범위 지킴: 동작이 돌기 시작하면 guard(스크립트 범위 + 권한)를 걸고, 주 프레임의 이동이 그 밖이면 끊는다.
// 스크립트가 끝나면 guard를 풀어 사람이 그 창을 마음대로 쓴다.

/** 띄울 브라우저: 실행 파일 경로나 Playwright의 channel */
export interface BrowserPick {
  readonly executablePath?: string;
  readonly channel?: 'chrome' | 'msedge';
}

export class BrowserSession {
  /** 한 동작이 기다리는 최대 시간 (찾기 · 누르기 · 이동) */
  static readonly ACTION_MS = 8000;
  private context: BrowserContext | null = null;
  private starting: Promise<BrowserContext> | null = null;
  private current: Page | null = null;
  private guard: ((host: string) => boolean) | null = null;
  /** guard가 끊은 이동의 호스트 (동작이 끝나면 읽고 비운다) */
  private blocked: string | null = null;

  constructor(
    private readonly pick: BrowserPick | null,
    private readonly profileDir = join(homedir(), '.moida', 'browser'),
    private readonly headless = false,
  ) {}

  /** 그 컴퓨터의 Chrome · Edge (MOIDA_HUB_BROWSER가 있으면 그 경로). 없으면 null: 손을 알리지 않는다 */
  static find(env = process.env.MOIDA_HUB_BROWSER): BrowserPick | null {
    if (env) return existsSync(env) ? { executablePath: env } : null;
    const chrome: Record<string, string[]> = {
      darwin: ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'],
      win32: [
        `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env['PROGRAMFILES(X86)']}\\Google\\Chrome\\Application\\chrome.exe`,
        `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
      ],
      linux: [
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/opt/google/chrome/chrome',
      ],
    };
    const edge: Record<string, string[]> = {
      darwin: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
      win32: [`${process.env['PROGRAMFILES(X86)']}\\Microsoft\\Edge\\Application\\msedge.exe`],
      linux: ['/usr/bin/microsoft-edge', '/opt/microsoft/msedge/msedge'],
    };
    const has = (list: string[] | undefined) => (list ?? []).some((p) => existsSync(p));
    if (has(chrome[process.platform])) return { channel: 'chrome' };
    if (has(edge[process.platform])) return { channel: 'msedge' };
    return null;
  }

  /** 지금 탭 (없으면 띄운다) */
  async page(): Promise<Page> {
    const context = await this.open();
    if (!this.current || this.current.isClosed())
      this.current = context.pages().at(-1) ?? (await context.newPage());
    return this.current;
  }

  /** 띄우지 않고 지금 탭 (없으면 null): 대상 · 조건을 볼 때 */
  peek(): Page | null {
    return this.current && !this.current.isClosed() ? this.current : null;
  }

  /** 지금 탭의 호스트. 아직 없거나 http(s)가 아니면 null */
  host(): string | null {
    const url = this.peek()?.url() ?? '';
    return /^https?:/.test(url) ? new URL(url).hostname.toLowerCase() : null;
  }

  pages(): Page[] {
    return this.context?.pages() ?? [];
  }

  use(page: Page): void {
    this.current = page;
  }

  /** 동작 하나를 범위 안에서: 그 동안 끊긴 이동이 있으면 out_of_scope */
  async guarded<T>(
    allows: (host: string) => boolean,
    signal: AbortSignal,
    work: () => Promise<T>,
  ): Promise<T> {
    this.guard = allows;
    this.blocked = null;
    const out = await BrowserSession.until(signal, work());
    const blocked = this.blocked;
    this.blocked = null;
    // 끊긴 이동은 오류 쪽을 남긴다: 앞 쪽으로 돌린다
    const page = this.peek();
    if (blocked && page?.url().startsWith('chrome-error:')) await page.goBack().catch(() => {});
    if (blocked) throw new HandError('out_of_scope', `범위 밖으로 가려 해서 막았어요: ${blocked}`);
    return out;
  }

  /** 스크립트가 끝났다: 사람의 창으로 돌린다 */
  release(): void {
    this.guard = null;
    this.blocked = null;
  }

  async close(): Promise<void> {
    const context = this.context;
    this.context = null;
    this.current = null;
    await context?.close().catch(() => {});
  }

  /** 멈추면 기다리지 않는다 (Playwright 동작은 시간 제한으로 끝난다) */
  static until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
    if (signal.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      const stop = () => reject(signal.reason);
      signal.addEventListener('abort', stop, { once: true });
      work.then(
        (v) => {
          signal.removeEventListener('abort', stop);
          resolve(v);
        },
        (e) => {
          signal.removeEventListener('abort', stop);
          reject(e);
        },
      );
    });
  }

  private open(): Promise<BrowserContext> {
    if (this.context) return Promise.resolve(this.context);
    if (!this.pick) return Promise.reject(new HandError('no_hand', 'Chrome · Edge가 없어요'));
    this.starting ??= this.launch(this.pick).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async launch(pick: BrowserPick): Promise<BrowserContext> {
    let context: BrowserContext;
    try {
      context = await chromium.launchPersistentContext(this.profileDir, {
        ...pick,
        headless: this.headless,
        viewport: null,
        // 내려받기는 download 동작만 to 폴더에 둔다 (H3b). 다른 동작으로 받아진 것은 브라우저의 임시 폴더에 있다가 꺼질 때 지워진다
        acceptDownloads: true,
      });
    } catch (error) {
      throw new HandError(
        'no_hand',
        `브라우저를 띄우지 못했어요: ${(error as Error).message.split('\n')[0]}`,
      );
    }
    context.setDefaultTimeout(BrowserSession.ACTION_MS);
    await context.route('**/*', (route) => this.route(route));
    // 동작이 연 새 탭 · 팝업이 지금 탭이 된다
    context.on('page', (page) => {
      if (this.guard) this.current = page;
    });
    context.on('close', () => {
      if (this.context === context) {
        this.context = null;
        this.current = null;
      }
    });
    this.context = context;
    return context;
  }

  /** 주 프레임의 이동만 본다 (이미지 · 스크립트 같은 하위 요청은 그대로) */
  private route(route: Route): Promise<void> {
    const request = route.request();
    const guard = this.guard;
    if (!guard || !request.isNavigationRequest() || request.frame().parentFrame())
      return route.continue();
    const url = request.url();
    if (!/^https?:/.test(url)) return route.continue();
    const host = Permits.targetOf('browser', url);
    if (guard(host)) return route.continue();
    this.blocked = host;
    return route.abort('blockedbyclient');
  }
}
