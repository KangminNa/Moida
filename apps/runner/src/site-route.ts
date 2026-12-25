import { isIP } from 'node:net';
import { ExploreProxy } from './explore-proxy';
import { OriginRule } from './origin-rule';

// 사이트 일의 나가는 길 (2026-12-25, docs/브라우저.md). 일의 브라우저 컨텍스트마다 이 프록시 하나로만 나간다.
// 관문의 가로채기(FetchGuard)는 탭에 붙은 세션의 요청만 본다: 웹소켓 · 공유 워커 · 서비스 워커의 요청은 지나가지 않는다.
// 프록시는 컨텍스트에 걸리므로 무엇이 보냈든 허용 출처 밖으로 나가지 못한다. 허용 밖 이름은 풀어 보지도 않는다.
// 컨텍스트의 탭은 일이 끝난 뒤에도 남는다 (승인을 기다리는 탭). 프록시도 컨텍스트와 함께 산다:
//   · 일이 도는 동안과 승인을 기다리는 동안은 허용 출처만 (narrow)
//   · 사람이 넘겨받은 탭(같이 하기 · 본인 인증 · 승인한 클릭)은 밖의 공개 주소까지 (widen). 결제 · 인증 회사의 화면이 열려야 한다
export class SiteRoute {
  /** 프록시가 막은 출처와 횟수 (막힌 출처 기록에 합친다) */
  readonly blocked = new Map<string, number>();

  private constructor(
    private readonly proxy: ExploreProxy,
    private readonly rule: { origins: readonly string[]; wide: boolean },
  ) {}

  /** port: 러너가 다시 떴을 때 남아 있는 컨텍스트가 쓰던 포트 (0이면 빈 포트) */
  static async open(origins: readonly string[], port = 0, wide = false): Promise<SiteRoute> {
    const rule = { origins, wide };
    let route: SiteRoute | null = null;
    const proxy = await ExploreProxy.start(
      (address, at, host) =>
        SiteRoute.listed(rule.origins, host, at)
          ? ExploreProxy.near(address) && isIP(host) === 0 && !ExploreProxy.local(host)
          : ExploreProxy.internal(address),
      (host, at) => {
        if (rule.wide || SiteRoute.allows(rule.origins, host, at)) return true;
        route?.count(host, at);
        return false;
      },
      port,
    );
    route = new SiteRoute(proxy, rule);
    return route;
  }

  get url(): string {
    return this.proxy.url;
  }

  get port(): number {
    return Number(new URL(this.proxy.url).port);
  }

  get origins(): readonly string[] {
    return this.rule.origins;
  }

  get wide(): boolean {
    return this.rule.wide;
  }

  /** 허용 출처만 (일이 돈다). 열려 있던 연결은 끊는다: 넓을 때 연 것이 남지 않게 */
  narrow(origins: readonly string[]): void {
    this.rule.origins = origins;
    this.rule.wide = false;
    this.blocked.clear();
    this.proxy.drop();
  }

  /** 사람이 넘겨받았다: 밖의 공개 주소까지 */
  widen(): void {
    this.rule.wide = true;
  }

  close(): Promise<void> {
    return this.proxy.close();
  }

  private count(host: string, port: number): void {
    const { origin } = new URL(SiteRoute.web(host, port)[port === 80 ? 1 : 0]);
    this.blocked.set(origin, (this.blocked.get(origin) ?? 0) + 1);
  }

  private static web(host: string, port: number): [string, string] {
    const name = isIP(host) === 6 ? `[${host}]` : host;
    return [`https://${name}:${port}`, `http://${name}:${port}`];
  }

  private static allows(origins: readonly string[], host: string, port: number): boolean {
    return SiteRoute.web(host, port).some((url) => OriginRule.allows(origins, url));
  }

  /** 와일드카드가 아니라 그 출처를 바로 적었는가 (집 안의 사이트처럼 내부 주소여도 연다) */
  private static listed(origins: readonly string[], host: string, port: number): boolean {
    return SiteRoute.allows(
      origins.filter((o) => OriginRule.EXACT.test(o)),
      host,
      port,
    );
  }
}
