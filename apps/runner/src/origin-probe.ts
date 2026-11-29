import { pause } from './backoff';
import { BrowserPages } from './browser-page';
import { DevToolsSession } from './browser-tabs';
import { OriginRule } from './origin-rule';

// 막힌 출처의 확인 로드 (2026-11-29). 요청 기록(NetworkTap)은 0.4초마다 탭을 찾아 붙어서, 붙기 전 첫 로드에서만 나가는
// 스크립트(인스타그램의 static.cdninstagram.com 같은 것)를 놓칠 수 있다. AI가 stop "origins"로 멈추면 러너(AI 없음)가
// 그 화면을 한 번 더 연다: 로그인 프로필에 빈 탭을 열고, 이동하기 전에 CDP로 붙어 모든 요청을 가로채고(Fetch.enable),
// 허용 출처 밖의 http(s) 요청은 내보내지 않고 막으면서(Fetch.failRequest) 그 출처를 센다. 막는 규칙은 Playwright MCP의
// --allowed-origins와 같아서 확인 로드가 새 바깥 요청을 만들지 않는다. 서비스 워커는 건너뛴다 (워커의 요청은 이 탭의
// 가로채기에 걸리지 않는다). load 뒤 몇 초 기다리고 탭을 닫는다. 화면에서 아무것도 누르거나 치지 않는다.
export class OriginProbe {
  /** load 뒤 늦게 붙는 스크립트를 기다리는 시간 */
  static readonly SETTLE_MS = 3_000;
  /** 확인 로드 전체의 상한 */
  static readonly MAX_MS = 15_000;
  /** 세는 출처의 수 (NetworkTap.BLOCKED_MAX와 같다) */
  private static readonly ORIGINS_MAX = 30;

  constructor(
    /** CDP 주소 (MOIDA_BROWSER_URL) */
    private readonly endpoint: string,
    private readonly settleMs = OriginProbe.SETTLE_MS,
    private readonly maxMs = OriginProbe.MAX_MS,
  ) {}

  /** 일하는 동안 센 것(NetworkTap)에 확인 로드로 센 것을 더한다. 확인 로드를 못 하면 센 것만 */
  async withSeen(
    seen: ReadonlyMap<string, number>,
    stop: { pageUrl: string },
    origins: readonly string[],
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, number>> {
    const merged = new Map(seen);
    const probed = await this.blocked(stop.pageUrl, origins, signal).catch(() => new Map());
    for (const [origin, n] of probed) merged.set(origin, (merged.get(origin) ?? 0) + n);
    return merged;
  }

  /** 허용 출처 안의 page_url을 열어 막힌 출처와 횟수를 센다. page_url이 허용 출처 밖이면 열지 않고 빈 목록 */
  async blocked(
    pageUrl: string,
    origins: readonly string[],
    signal: AbortSignal,
  ): Promise<Map<string, number>> {
    const counted = new Map<string, number>();
    if (!OriginRule.allows(origins, pageUrl)) return counted;
    const pages = new BrowserPages(this.endpoint);
    const tab = await pages.open('about:blank', signal);
    const started = Date.now();
    let s: DevToolsSession | null = null;
    try {
      s = await DevToolsSession.open(tab.socket, signal);
      const session = s;
      session.on('Fetch.requestPaused', (p) => {
        const requestId = String(p.requestId);
        const url = String((p.request as { url?: unknown } | undefined)?.url ?? '');
        const target = URL.canParse(url) ? new URL(url) : null;
        const web = target?.protocol === 'https:' || target?.protocol === 'http:';
        if (target && web && !OriginRule.allows(origins, target.origin)) {
          const seen = counted.get(target.origin);
          if (seen !== undefined || counted.size < OriginProbe.ORIGINS_MAX)
            counted.set(target.origin, (seen ?? 0) + 1);
          void session
            .send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
            .catch(() => undefined);
        } else void session.send('Fetch.continueRequest', { requestId }).catch(() => undefined);
      });
      await session.send('Network.enable');
      await session.send('Network.setBypassServiceWorker', { bypass: true });
      await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      await session.send('Page.enable');
      const loaded = session.next('Page.loadEventFired');
      await session.send('Page.navigate', { url: pageUrl });
      await Promise.race([loaded, pause(this.maxMs, signal)]);
      const left = this.maxMs - (Date.now() - started);
      await pause(Math.max(0, Math.min(this.settleMs, left)), signal);
    } finally {
      s?.close();
      await fetch(`${this.endpoint}/json/close/${tab.id}`).catch(() => undefined);
    }
    return counted;
  }
}
