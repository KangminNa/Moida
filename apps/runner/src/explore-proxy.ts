import { lookup } from 'node:dns/promises';
import {
  createServer,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from 'node:http';
import { type AddressInfo, BlockList, connect, isIP, type Socket } from 'node:net';

/** 막을 주소인가 (풀어 본 IP와 포트, 부른 이름) */
export type AddressRule = (address: string, port: number, host: string) => boolean;
/** 이름을 풀어 보기 전에: 그 호스트로 나가도 되는가 */
export type HostRule = (host: string, port: number) => boolean;

// 로그인 없는 새 빈 컨텍스트의 나가는 길 (2차 3단계 2026-11-14 둘러보기에서 시작, 둘러보기는 2026-12-06 B4에 없앴다).
// 에이전트의 읽기(browser_read, TabReader)가 이 프록시로만 나간다 (그 컨텍스트에만 걸리는 프록시, 다른 탭 · 로그인된 프로필은 그대로). 이름을 풀어 본 뒤 그 주소로만 붙어서
// 이 서버 · 내부망 · 메타데이터 · Tailscale(CGNAT) 주소를 막는다: 페이지가 리다이렉트 · 하위 요청으로 가도 같다.
// 브라우저 정책(URLBlocklist)은 이름 몇 개만 막을 수 있고 IP 대역을 적을 수 없어서 대역은 여기서 막는다.
// 사이트 일의 컨텍스트도 이 프록시로 나간다. 이름 규칙(HostRule)으로 그 일의 허용 출처만 연다 (SiteRoute, 2026-12-25).
// 프록시는 일마다 띄우고 끝나면 닫는다. 127.0.0.1에만 열린다 (서버 러너는 브라우저와 같은 네트워크다).
export class ExploreProxy {
  private static readonly BLOCKED = ExploreProxy.blockList();
  private static readonly NEAR = ExploreProxy.nearList();
  private static readonly REFUSED =
    'HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';

  private readonly sockets = new Set<Socket>();

  private constructor(
    private readonly server: Server,
    private readonly blocked: AddressRule,
    private readonly knows: HostRule,
  ) {}

  /** 127.0.0.1에 띄운다 (port가 0이면 빈 포트) */
  static async start(
    blocked: AddressRule = ExploreProxy.internal,
    knows: HostRule = () => true,
    port = 0,
  ): Promise<ExploreProxy> {
    const server = createServer();
    const proxy = new ExploreProxy(server, blocked, knows);
    server.on('request', (req, res) => void proxy.forward(req, res));
    server.on('connect', (req, socket, head) => void proxy.tunnel(req, socket as Socket, head));
    server.on('connection', (socket) => {
      proxy.sockets.add(socket);
      socket.once('close', () => proxy.sockets.delete(socket));
    });
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', fail);
        done();
      });
    });
    return proxy;
  }

  /** 브라우저에 줄 프록시 주소 */
  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** 열린 연결을 모두 끊는다 (규칙이 바뀌었을 때) */
  drop(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  async close(): Promise<void> {
    this.drop();
    await new Promise((done) => this.server.close(done));
  }

  /** 밖의 공개 주소가 아닌 곳: 사설 · 루프백 · 링크 로컬(클라우드 메타데이터) · CGNAT(Tailscale) · 멀티캐스트 · 예약 */
  static internal(address: string): boolean {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
    const ip = mapped ?? address;
    return ExploreProxy.BLOCKED.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
  }

  /** localhost와 그 아래 이름: 브라우저처럼 늘 이 컴퓨터다 (이름 서버에 묻지 않는다) */
  static local(host: string): boolean {
    return /(^|\.)localhost$/i.test(host);
  }

  /** 이 서버 자신과 링크 로컬(클라우드 메타데이터): 바로 적은 출처의 이름이 이리로 풀려도 열지 않는다 */
  static near(address: string): boolean {
    const ip = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1] ?? address;
    return ExploreProxy.NEAR.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
  }

  /** 이름을 풀어 붙을 주소 하나. 풀린 주소 가운데 하나라도 막을 곳이면 null (이름 하나로 안팎을 섞지 못하게) */
  private async target(host: string, port: number): Promise<string | null> {
    const bare = host.replace(/^\[|\]$/g, '');
    if (!bare || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
    if (!this.knows(bare, port)) return null;
    const found = ExploreProxy.local(bare)
      ? [{ address: '127.0.0.1' }]
      : await lookup(bare, { all: true }).catch(() => []);
    if (found.length === 0 || found.some((a) => this.blocked(a.address, port, bare))) return null;
    return found[0]?.address ?? null;
  }

  /** https(와 wss): CONNECT 호스트:포트 → 그 주소로 터널 */
  private async tunnel(req: IncomingMessage, socket: Socket, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy());
    const at = (req.url ?? '').lastIndexOf(':');
    const host = (req.url ?? '').slice(0, at);
    const port = Number((req.url ?? '').slice(at + 1));
    const address = at > 0 ? await this.target(host, port) : null;
    if (address === null) {
      socket.end(ExploreProxy.REFUSED);
      return;
    }
    const upstream = connect({ host: address, port }, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  }

  /** http: 주소 전체가 든 요청 → 그 주소로 보내고 답을 그대로 */
  private async forward(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = URL.canParse(req.url ?? '') ? new URL(req.url ?? '') : null;
    const port = url ? Number(url.port || 80) : 0;
    const address = url?.protocol === 'http:' ? await this.target(url.hostname, port) : null;
    if (url === null || address === null) {
      res
        .writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
        .end('Moida: 막힌 주소예요');
      return;
    }
    const headers = { ...req.headers };
    delete headers['proxy-connection'];
    delete headers['proxy-authorization'];
    const out = request(
      {
        host: address,
        port,
        method: req.method,
        path: `${url.pathname}${url.search}`,
        headers,
        setHost: false,
        // 러너의 HTTP_PROXY(NODE_USE_ENV_PROXY)를 타지 않게
        agent: false,
      },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      },
    );
    out.on('error', () => res.destroy());
    req.pipe(out);
  }

  private static nearList(): BlockList {
    const list = new BlockList();
    list.addSubnet('0.0.0.0', 8, 'ipv4');
    list.addSubnet('127.0.0.0', 8, 'ipv4');
    list.addSubnet('169.254.0.0', 16, 'ipv4');
    list.addSubnet('::', 127, 'ipv6');
    list.addSubnet('fe80::', 10, 'ipv6');
    return list;
  }

  private static blockList(): BlockList {
    const list = new BlockList();
    for (const [net, bits] of [
      ['0.0.0.0', 8],
      ['10.0.0.0', 8],
      ['100.64.0.0', 10],
      ['127.0.0.0', 8],
      ['169.254.0.0', 16],
      ['172.16.0.0', 12],
      ['192.0.0.0', 24],
      ['192.0.2.0', 24],
      ['192.168.0.0', 16],
      ['198.18.0.0', 15],
      ['198.51.100.0', 24],
      ['203.0.113.0', 24],
      ['224.0.0.0', 3],
    ] as const)
      list.addSubnet(net, bits, 'ipv4');
    for (const [net, bits] of [
      // IPv4를 담은 주소 (호환 · NAT64 · 6to4)로 안쪽 주소에 닿지 못하게
      ['::', 96],
      ['64:ff9b::', 96],
      ['64:ff9b:1::', 48],
      ['2002::', 16],
      ['100::', 64],
      ['2001:db8::', 32],
      ['fc00::', 7],
      ['fe80::', 10],
      ['ff00::', 8],
    ] as const)
      list.addSubnet(net, bits, 'ipv6');
    return list;
  }
}
