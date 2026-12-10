import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';

// 시험용 가짜 Chrome 원격 조종(CDP): /json/list와 탭의 웹소켓만. 받은 명령을 모아 두고 정해진 답을 돌려준다.
// 웹소켓은 글자 틀만 다룬다 (클라이언트 틀은 가려져 오고, 서버 틀은 가리지 않는다. RFC 6455).

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export class FakeCdp {
  /** 탭이 받은 명령 (순서대로) */
  readonly calls: { tab: string; method: string; params: Record<string, unknown> }[] = [];
  /** /json/list가 돌려줄 대상 */
  targets: { id: string; type: string; title: string; url: string }[] = [
    { id: 'A'.repeat(32), type: 'page', title: '첫 탭', url: 'https://example.com/' },
    { id: 'B'.repeat(32), type: 'page', title: '도구', url: 'devtools://devtools/inspector.html' },
    {
      id: 'C'.repeat(32),
      type: 'service_worker',
      title: '에이전트',
      url: 'https://example.com/sw.js',
    },
    { id: 'D'.repeat(32), type: 'page', title: '둘째 탭', url: 'https://example.org/' },
  ];

  /** Runtime.evaluate(returnByValue)가 돌려줄 값 (screen_read 시험). null이면 빈 답 */
  evaluated: unknown = null;

  /** Runtime.callFunctionOn(returnByValue)이 돌려줄 값 (파일 넣기 시험). null이면 빈 답 */
  called: unknown = null;
  /** DOM.resolveNode가 칸을 찾는가 (false면 페이지가 바뀌어 칸이 사라진 것처럼) */
  resolves = true;

  /** 새 탭으로 연 주소 (순서대로) */
  readonly opened: string[] = [];

  /** 흘려보내기를 시작하면 그림을 보내는가 (false면 가려진 탭처럼 보내지 않는다) */
  screencast = true;
  /** 그림 하나의 크기 (바이트). 크게 하면 받는 쪽이 밀린다 (밀린 그림 버리기 시험) */
  frameBytes = 0;
  private frames = 0;
  /** 탭마다 붙은 웹소켓 (그림을 마음대로 보내기) */
  private readonly sockets = new Map<string, Duplex>();

  private constructor(private readonly server: Server) {}

  /** 그 탭에 붙은 흘려보내기로 그림을 count개 바로 보낸다 (화면이 빨리 바뀌는 페이지) */
  push(tab: string, count: number): void {
    const socket = this.sockets.get(tab);
    for (let i = 0; i < count && socket; i++) this.pushFrame(socket);
  }

  /** 그 탭에 붙은 연결로 이벤트 하나를 보낸다 (파일 고르기 창 · 페이지 이동) */
  emit(tab: string, method: string, params: Record<string, unknown>): void {
    this.sockets.get(tab)?.write(FakeCdp.frame(JSON.stringify({ method, params })));
  }

  /** 흘려보낸 그림 하나 (Page.screencastFrame 이벤트). 그림 글자는 몇 번째인지 (frameBytes면 그만큼 채운다) */
  private pushFrame(socket: Duplex): void {
    if (!this.screencast) return;
    this.frames += 1;
    const text = `frame-${this.frames}`;
    const params = {
      data: Buffer.from(text.padEnd(Math.max(text.length, this.frameBytes), '.')).toString(
        'base64',
      ),
      sessionId: this.frames,
      metadata: {
        deviceWidth: 1280.4,
        deviceHeight: 720,
        pageScaleFactor: 1,
        offsetTop: 0,
        timestamp: Date.now() / 1000,
      },
    };
    socket.write(FakeCdp.frame(JSON.stringify({ method: 'Page.screencastFrame', params })));
  }

  static async start(): Promise<FakeCdp> {
    const server = createServer();
    const fake = new FakeCdp(server);
    server.on('request', (req, res) => {
      const url = String(req.url);
      const json = (body: unknown) =>
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (url === '/json/list') return json(fake.targets);
      // 새 탭 (PUT /json/new?<주소>) · 탭 닫기 (/json/close/<id>): 탭 목록을 바꾸고 무엇을 열었는지 남긴다
      if (url.startsWith('/json/new') && req.method === 'PUT') {
        const id = `N${fake.targets.length}`.padEnd(32, 'N');
        const opened = decodeURIComponent(url.slice('/json/new?'.length));
        fake.opened.push(opened);
        fake.targets.unshift({ id, type: 'page', title: '', url: opened });
        return json({ id });
      }
      if (url.startsWith('/json/close/')) {
        const id = url.slice('/json/close/'.length);
        fake.targets = fake.targets.filter((t) => t.id !== id);
        return res.writeHead(200).end('Target is closing');
      }
      res.writeHead(404).end();
    });
    server.on('upgrade', (req, socket) =>
      fake.accept(String(req.url), String(req.headers['sec-websocket-key']), socket),
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return fake;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  close(): Promise<void> {
    // 웹소켓으로 넘어간 연결은 HTTP 서버가 닫지 않는다 (흘려보내기가 붙어 있으면 30초를 기다리게 된다)
    for (const socket of this.sockets.values()) socket.destroy();
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  private accept(url: string, key: string, socket: Duplex): void {
    const tab = url.replace('/devtools/page/', '');
    const accept = createHash('sha1')
      .update(key + GUID)
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    this.sockets.set(tab, socket);
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const frame = FakeCdp.read(buffer);
        if (!frame) return;
        buffer = buffer.subarray(frame.size);
        if (frame.opcode === 8) {
          socket.end();
          return;
        }
        const message = JSON.parse(frame.text) as {
          id: number;
          method: string;
          params: Record<string, unknown>;
        };
        this.calls.push({ tab, method: message.method, params: message.params });
        const answer =
          message.method === 'Runtime.evaluate' && this.evaluated !== null
            ? { result: { result: { type: 'object', value: this.evaluated } } }
            : message.method === 'Runtime.callFunctionOn' && this.called !== null
              ? { result: { result: { type: typeof this.called, value: this.called } } }
              : message.method === 'DOM.resolveNode'
                ? this.resolves
                  ? { result: { object: { type: 'object', objectId: 'node-1' } } }
                  : { error: { message: 'No node with given id found' } }
                : FakeCdp.answer(message.method);
        socket.write(FakeCdp.frame(JSON.stringify({ id: message.id, ...answer })));
        // 흘려보내기: 시작하면 그림 하나, 받았다는 답(ack)마다 다음 그림 하나 (screencast 켤 때만)
        if (this.screencast && message.method === 'Page.startScreencast') this.pushFrame(socket);
        if (
          message.method === 'Input.dispatchMouseEvent' &&
          message.params.type === 'mouseReleased'
        )
          this.pushFrame(socket);
      }
    });
    socket.on('error', () => undefined);
  }

  private static answer(method: string): object {
    if (method === 'Page.getLayoutMetrics')
      return { result: { cssVisualViewport: { clientWidth: 1280.4, clientHeight: 720 } } };
    if (method === 'Page.captureScreenshot')
      return { result: { data: Buffer.from('jpeg').toString('base64') } };
    if (method === 'Page.getNavigationHistory')
      return { result: { currentIndex: 1, entries: [{ id: 11 }, { id: 12 }, { id: 13 }] } };
    if (method === 'Page.navigate') return { error: { message: 'Cannot navigate to invalid URL' } };
    // 쿠키 지우기 시험: example.com(하위 도메인에도 가는 것) · 그 하위 도메인 · 다른 사이트
    if (method === 'Network.getAllCookies')
      return {
        result: {
          cookies: [
            { name: 'sid', domain: '.example.com', path: '/' },
            { name: 'pref', domain: 'shop.example.com', path: '/' },
            { name: 'other', domain: 'example.org', path: '/' },
          ],
        },
      };
    return { result: {} };
  }

  /** 가려진 클라이언트 틀 하나. 다 오지 않았으면 null */
  private static read(b: Buffer): { opcode: number; text: string; size: number } | null {
    if (b.length < 2) return null;
    const opcode = (b[0] ?? 0) & 0x0f;
    let length = (b[1] ?? 0) & 0x7f;
    let at = 2;
    if (length === 126) {
      if (b.length < 4) return null;
      length = b.readUInt16BE(2);
      at = 4;
    } else if (length === 127) {
      if (b.length < 10) return null;
      length = Number(b.readBigUInt64BE(2));
      at = 10;
    }
    if (b.length < at + 4 + length) return null;
    const mask = b.subarray(at, at + 4);
    const body = Buffer.from(b.subarray(at + 4, at + 4 + length));
    for (let i = 0; i < body.length; i++) body[i] = (body[i] ?? 0) ^ (mask[i % 4] ?? 0);
    return { opcode, text: body.toString('utf8'), size: at + 4 + length };
  }

  /** 가리지 않은 서버 글자 틀 */
  private static frame(text: string): Buffer {
    const body = Buffer.from(text, 'utf8');
    if (body.length < 126) return Buffer.concat([Buffer.from([0x81, body.length]), body]);
    if (body.length < 65_536) {
      const head = Buffer.from([0x81, 126, 0, 0]);
      head.writeUInt16BE(body.length, 2);
      return Buffer.concat([head, body]);
    }
    const head = Buffer.alloc(10);
    head[0] = 0x81;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(body.length), 2);
    return Buffer.concat([head, body]);
  }
}
