import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import type { BrowserHost } from './browser-host';
import { BrowserUnavailable } from './browser-tabs';
import { type DownloadPlace, GateDownloads } from './cdp-downloads';
import { CdpFilter, GateScope, type Relay } from './cdp-filter';
import { FetchGuard } from './cdp-guard';
import { CdpHold, type HoldRelay } from './cdp-hold';
import { HomeContext } from './cdp-home';
import { PageFilter } from './cdp-page-filter';
import { CdpStep } from './cdp-step';
import { WsPeer } from './ws-peer';

// 일 하나 전용 CDP 관문 (2026-11-30, 브라우저 설계 3번 A단계: 탭이 쌓이거나 멈춘 탭이 있으면 Playwright MCP의 붙기가
// 30초를 넘겨 일이 실패했다). 러너 안 127.0.0.1의 빈 포트에 CDP 끝점(/json/version · /json/list · 브라우저 웹소켓)을 열고,
// 연결마다 Chromium에 대신 붙어 글을 나르되 그 일의 탭만 보이게 거른다 (CdpFilter).
//   · Playwright는 붙을 때 보이는 탭에만 붙어 준비한다: 다른 탭이 몇 개든 · 멈췄든 붙기가 그 탭들을 기다리지 않는다
//   · AI는 사람이 보던 탭 · 다른 일의 탭 · 승인 클릭을 기다리는 탭을 보지도 만지지도 못한다
// 콘솔 화면 · 승인 클릭 · 로그인 칸 넣기 · 확인 로드는 관문을 거치지 않는다 (러너 · 서버의 믿는 연결).
// 웹 페이지는 관문에 붙지 못한다 (2026-12-25): 브라우저가 붙이는 머리글(Origin · Sec-Fetch-Site)이나 다른 Host가 있으면 거절하고,
// 브라우저 단위 웹소켓의 주소에는 일마다 새로 만든 비밀값이 든다 (/json/version을 읽을 수 있는 쪽만 안다).
// 내가 하기 (2026-12-01): 사람이 쥔 동안 AI의 명령을 관문에서 붙잡는다 (CdpHold, 관문의 모든 연결이 함께 쓴다).
export class CdpGate {
  private readonly peers = new Set<{ close(): void }>();
  /** 연결마다 건 바깥 가로채기 (막은 출처를 모은다) */
  private readonly guards: FetchGuard[] = [];
  /** 내가 하기: 사람이 쥔 동안 AI의 명령을 붙잡는다 (SiteTurn이 서버의 답으로 정한다) */
  readonly hold = new CdpHold();
  /** 지금 단계 (누르는 중 · 입력하는 중, 2026-12-05): 관문을 지난 명령의 이름만 본다. SiteTurn이 알린다 */
  readonly step = new CdpStep();
  /** 이 일의 탭에서 시작한 내려받기 (검색 S8 (b)) */
  readonly downloads: GateDownloads;
  private closed = false;
  /** 브라우저 단위 웹소켓 주소의 비밀값 */
  private readonly secret = randomBytes(24).toString('hex');

  private constructor(
    private readonly server: Server,
    private readonly host: BrowserHost,
    readonly scope: GateScope,
    /**
     * 바깥 가로채기의 허용 출처 (2026-11-30): 있으면 이 관문의 모든 연결(브라우저 · 탭 단위)에 건다.
     * 사이트 일은 늘 건다 (2026-12-03 D7). null은 테스트에서만
     */
    readonly origins: readonly string[] | null,
    /** 내려받기 자리. 없으면 내려받기를 막는다 */
    downloads: DownloadPlace | null = null,
  ) {
    this.downloads = new GateDownloads(downloads);
  }

  /**
   * 관문을 연다. tabs: 처음부터 허락하는 탭 (일 시작 때 러너가 연 탭).
   * origins가 있으면 모든 연결에 바깥 가로채기를 건다: 이 일의 탭은 허용 출처 밖으로 요청하지 못한다 (FetchGuard)
   */
  static async open(
    host: BrowserHost,
    tabs: readonly string[],
    origins: readonly string[] | null = null,
    downloads: DownloadPlace | null = null,
    /** 그 일의 컨텍스트 (B5): 있으면 그 안의 탭은 모두 이 일의 것이고 기본 컨텍스트 명령이 그리로 간다 */
    home: string | null = null,
  ): Promise<CdpGate> {
    const server = createServer();
    const proxy = home ? (host.routeOf(home)?.url ?? null) : null;
    const scope = new GateScope(tabs, home ? new HomeContext(home, proxy) : null);
    const gate = new CdpGate(server, host, scope, origins, downloads);
    server.on('request', (req, res) => void gate.serve(req, res));
    server.on('upgrade', (req, socket) => gate.upgrade(req, socket));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return gate;
  }

  /**
   * 사이트 일의 관문: 일의 컨텍스트(허용 출처의 쿠키만, 2026-12-06 B5)에 빈 탭 하나를 열고 그 컨텍스트만 허락한다.
   * 이어 가는 탭이 러너가 만든 컨텍스트에 있으면 그 컨텍스트로, 예전 탭(로그인된 프로필)이면 그 탭만 허락한다.
   * 브라우저 호스트가 없으면 null (개발). 못 열면 BrowserUnavailable: 관문 없이 AI를 브라우저에 바로 붙이지 않는다 (2026-12-25)
   */
  static async forJob(
    host: BrowserHost | null,
    origins: readonly string[] | null = null,
    /** 이어 갈 탭 (승인 뒤 파일을 넣은 탭, 2026-11-30): 있으면 새 탭 대신 그 탭을 허락한다 */
    keep: string | null = null,
    downloads: DownloadPlace | null = null,
  ): Promise<CdpGate | null> {
    if (host === null) return null;
    try {
      if (keep !== null) {
        // AI가 쓰는 탭이 된다: 로그인에 다시 쓰지 않는다. 사람이 넘겨받으며 넓힌 길은 다시 허용 출처만으로
        host.logins.forget(keep);
        const home = await host.contextOf(keep);
        if (home) await host.narrow(home, origins ?? []);
        return await CdpGate.open(host, [keep], origins, downloads, home);
      }
      const opened = await host.openJobTab(origins ?? []);
      return await CdpGate.open(host, [opened.targetId], origins, downloads, opened.contextId);
    } catch (error) {
      throw new BrowserUnavailable(`일의 탭을 열지 못했어요: ${(error as Error).message}`);
    }
  }

  /** Playwright에 줄 CDP 주소 (--cdp-endpoint) */
  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** 이 관문의 가로채기가 막은 출처와 횟수 (탭 이동 · 새 탭 · 그림 · 스크립트 모두, 막힌 출처 승인 요청에 쓴다) */
  blocked(): ReadonlyMap<string, number> {
    const all = new Map<string, number>();
    for (const g of this.guards)
      for (const [origin, n] of g.blocked) all.set(origin, (all.get(origin) ?? 0) + n);
    // 가로채기가 보지 못한 것(웹소켓 · 공유 워커)은 나가는 길이 막고 센다
    const home = this.scope.home;
    for (const [origin, n] of (home && this.host.routeOf(home.id)?.blocked) ?? [])
      all.set(origin, (all.get(origin) ?? 0) + n);
    return all;
  }

  /** 지금 허락한 탭 (시험 · 끝날 때 정리용) */
  tabs(): readonly string[] {
    return [...this.scope.targets];
  }

  /** 관문을 닫는다: 붙은 연결을 모두 끊는다 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.hold.close();
    for (const peer of this.peers) peer.close();
    this.peers.clear();
    this.server.closeAllConnections();
    await new Promise<void>((done) => this.server.close(() => done()));
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(String(req.url), 'http://gate').pathname.replace(/\/+$/, '');
    const json = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    };
    if (!this.trusted(req)) return json(403, { error: '웹 페이지는 관문에 붙지 못해요' });
    try {
      if (path === '/json/version') {
        const version = await this.host.version();
        const port = (this.server.address() as AddressInfo).port;
        return json(200, {
          ...version,
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/${this.secret}`,
        });
      }
      if (path === '/json/list' || path === '/json') return json(200, await this.listed());
      // 새 탭 (/json/new?<주소>): 로그인된 프로필에 열고 이 일의 탭으로 허락한다
      if (path === '/json/new') {
        if (req.method !== 'PUT') return json(405, { error: 'PUT으로만 열어요' });
        const query = String(req.url).split('?').slice(1).join('?') || 'about:blank';
        if (query !== 'about:blank' && !/^https?:\/\//i.test(query))
          return json(400, { error: 'http · https 주소만 열어요' });
        const id = await this.host.openTab(query, this.scope.home?.id ?? null);
        this.scope.targets.add(id);
        const made = (await this.listed()).find((t) => t.id === id);
        return json(200, made ?? { id, type: 'page', url: query });
      }
      const [, verb, id] = /^\/json\/(close|activate)\/(.+)$/.exec(path) ?? [];
      if (verb && id) {
        if (!this.scope.targets.has(id)) return json(404, { error: '이 일의 탭이 아니에요' });
        if (verb === 'close') await this.host.closeTab(id);
        else await this.host.send('Target.activateTarget', { targetId: id });
        return json(200, {});
      }
      return json(404, { error: '관문은 브라우저 연결만 열어요' });
    } catch (error) {
      return json(502, { error: `브라우저에 닿지 못했어요: ${(error as Error).message}` });
    }
  }

  /** 이 일의 탭 목록 (탭 단위 웹소켓 주소는 관문의 것으로) */
  private async listed(): Promise<Record<string, unknown>[]> {
    const port = (this.server.address() as AddressInfo).port;
    return (await this.host.list())
      .filter((t) => this.scope.targets.has(String(t.id)))
      .map(({ webSocketDebuggerUrl: _w, devtoolsFrontendUrl: _d, ...rest }) => ({
        ...rest,
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${rest.id}`,
      }));
  }

  /** 브라우저 안의 웹 페이지가 보낸 요청이 아닌가 */
  private trusted(req: IncomingMessage): boolean {
    const port = (this.server.address() as AddressInfo).port;
    return (
      req.headers.origin === undefined &&
      req.headers['sec-fetch-site'] === undefined &&
      req.headers.host === `127.0.0.1:${port}`
    );
  }

  private upgrade(req: IncomingMessage, socket: Duplex): void {
    const path = new URL(String(req.url), 'http://gate').pathname;
    const page = /^\/devtools\/page\/(.+)$/.exec(path)?.[1];
    const allowed =
      path === `/devtools/browser/${this.secret}` || (!!page && this.scope.targets.has(page));
    if (this.closed || !allowed || !this.trusted(req)) {
      socket.end('HTTP/1.1 404 Not Found\r\n\r\n');
      return;
    }
    const peer = WsPeer.accept(req, socket);
    if (!peer) return;
    const guard = this.origins === null ? null : new FetchGuard(this.origins);
    if (guard) this.guards.push(guard);
    if (page) void this.pipe(peer, new PageFilter(guard), () => this.pageSocket(page));
    else
      void this.pipe(peer, new CdpFilter(this.scope, guard, this.downloads), () =>
        this.host.socketUrl(),
      );
  }

  /** 탭 하나의 Chromium 웹소켓 주소 */
  private async pageSocket(id: string): Promise<string> {
    const found = (await this.host.list()).find((t) => t.id === id);
    if (typeof found?.webSocketDebuggerUrl !== 'string') throw new Error('탭이 없어요');
    return found.webSocketDebuggerUrl;
  }

  /** 연결 하나: Chromium에 대신 붙고, 붙을 때까지 받은 글은 모아 두었다 보낸다 */
  private async pipe(
    peer: WsPeer,
    filter: CdpFilter | PageFilter,
    target: () => Promise<string>,
  ): Promise<void> {
    const waiting: string[] = [];
    let upstream: WebSocket | null = null;
    const link = {
      close: () => {
        peer.close();
        upstream?.close();
      },
    };
    this.peers.add(link);
    const send = (relay: Relay) => {
      for (const text of relay.down) peer.send(text);
      for (const text of relay.up) upstream?.send(text);
    };
    peer.ended(() => {
      this.peers.delete(link);
      if (upstream?.readyState === WebSocket.OPEN) {
        // 잡아 둔 새 탭을 풀어 주고 끊는다 (멈춰 선 탭을 남기지 않는다)
        for (const text of filter.releaseHeld().up) upstream.send(text);
      }
      upstream?.close();
    });
    const forward = (text: string) => {
      let relay: Relay;
      try {
        relay = filter.fromClient(text);
      } catch {
        return;
      }
      if (relay.up.includes(text)) this.step.saw(text);
      if (upstream?.readyState === WebSocket.OPEN) send(relay);
      else {
        for (const down of relay.down) peer.send(down);
        waiting.push(...relay.up);
      }
    };
    // 사람이 쥔 동안은 붙잡아 두었다가 풀릴 때 보낸다 (움직임은 보내지 않고 답한다)
    const deliver = (held: HoldRelay) => {
      if (held.down !== null) peer.send(held.down);
      else if (held.up !== null) forward(held.up);
    };
    peer.messages((text) => {
      const held = this.hold.take(text, deliver);
      if (held !== null) deliver(held);
    });
    try {
      upstream = new WebSocket(await target());
    } catch {
      peer.close();
      return;
    }
    const socket = upstream;
    socket.addEventListener('open', () => {
      // 탭 단위 연결이면 가로채기를 먼저 건다 (Playwright의 첫 명령보다 앞에)
      for (const text of filter.opened()) socket.send(text);
      for (const text of waiting.splice(0)) socket.send(text);
    });
    socket.addEventListener('message', (event) => {
      try {
        send(filter.fromUpstream(String(event.data)));
      } catch {
        // 알아볼 수 없는 글은 버린다
      }
    });
    socket.addEventListener('close', () => peer.close());
    socket.addEventListener('error', () => peer.close());
  }
}
