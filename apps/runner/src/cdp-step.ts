// 브라우저 일의 지금 단계 (2026-12-05, 대화 옆 칸의 "일하는 중" 층): 관문을 지난 AI(Playwright)의 CDP 명령을
// 이름만 보고 나눈다 (AI 없음). 대화 옆 칸이 "누르는 중 · 입력하는 중"과 누른 자리를 그린다.
// 원칙 8: 단계의 종류와 누른 자리(CSS px)만 남긴다. 입력한 글 · 읽은 글 · 요소의 글은 보지도 담지도 않는다
// 관문의 연결마다 같은 CdpStep 하나를 함께 쓴다 (CdpHold처럼)

type Message = { method?: string; params?: Record<string, unknown> };

/** 단계 하나: 종류와 (누름이면) 그 자리 */
export class BrowserStep {
  constructor(
    readonly kind: 'read' | 'look' | 'click' | 'type' | 'scroll' | 'navigate',
    readonly x: number | null = null,
    readonly y: number | null = null,
  ) {}

  same(other: BrowserStep): boolean {
    return this.kind === other.kind && this.x === other.x && this.y === other.y;
  }

  /** 움직임인가 (읽기 · 보기가 바로 덮지 않는다) */
  acts(): boolean {
    return this.kind !== 'read' && this.kind !== 'look';
  }
}

export class CdpStep {
  /** 움직임 뒤 이만큼은 읽기 · 보기로 덮지 않는다: Playwright는 누르기 앞뒤로 페이지를 여러 번 읽는다 */
  static readonly STICKY_MS = 1_200;
  private static readonly READS = [
    'Runtime.evaluate',
    'Runtime.callFunctionOn',
    'DOM.',
    'Accessibility.',
  ];
  private static readonly TYPES = new Set([
    'Input.insertText',
    'Input.dispatchKeyEvent',
    'Input.imeSetComposition',
  ]);
  private static readonly NAVIGATES = new Set([
    'Page.navigate',
    'Page.reload',
    'Page.navigateToHistoryEntry',
  ]);

  private last: BrowserStep | null = null;
  private lastAt = 0;
  /** 지난 알림 뒤 명령이 있었다 */
  private fresh = false;
  private wake: (() => void) | null = null;

  /** 관문을 지난 명령 하나 */
  saw(text: string, now = Date.now()): void {
    const step = CdpStep.classify(text);
    if (step === null) return;
    this.fresh = true;
    const last = this.last;
    if (last?.acts() && !step.acts() && now - this.lastAt < CdpStep.STICKY_MS) return;
    this.last = step;
    this.lastAt = now;
    if (last?.same(step)) return;
    this.wake?.();
    this.wake = null;
  }

  /** 알릴 단계: 지난 알림 뒤 명령이 있었으면 마지막 단계, 없었으면 null (서버가 "생각하는 중"을 정한다) */
  take(): BrowserStep | null {
    if (!this.fresh) return null;
    this.fresh = false;
    return this.last;
  }

  /** ms가 지나거나 단계가 바뀔 때까지 기다린다 */
  wait(ms: number, stop: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (stop.aborted || ms <= 0) return resolve();
      const done = () => {
        clearTimeout(timer);
        stop.removeEventListener('abort', done);
        if (this.wake === done) this.wake = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      stop.addEventListener('abort', done, { once: true });
      this.wake = done;
    });
  }

  /** 명령 이름으로 나눈다. 모르는 명령(준비 · 구독 · 마우스 옮기기)은 null */
  static classify(text: string): BrowserStep | null {
    let message: Message;
    try {
      message = JSON.parse(text) as Message;
    } catch {
      return null;
    }
    const method = typeof message.method === 'string' ? message.method : '';
    const params = message.params ?? {};
    if (method === 'Input.dispatchMouseEvent') {
      if (params.type === 'mouseWheel') return new BrowserStep('scroll');
      if (params.type !== 'mousePressed') return null;
      return new BrowserStep('click', CdpStep.px(params.x), CdpStep.px(params.y));
    }
    if (method === 'Input.synthesizeScrollGesture') return new BrowserStep('scroll');
    if (CdpStep.TYPES.has(method)) return new BrowserStep('type');
    if (CdpStep.NAVIGATES.has(method)) return new BrowserStep('navigate');
    if (method === 'Page.captureScreenshot') return new BrowserStep('look');
    if (CdpStep.READS.some((m) => (m.endsWith('.') ? method.startsWith(m) : method === m)))
      return new BrowserStep('read');
    return null;
  }

  private static px(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? Math.round(value)
      : null;
  }
}
