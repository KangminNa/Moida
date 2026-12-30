import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { PcTools } from './pc-tools';

// 앱의 로컬 MCP 서버 (M3, docs/허브.md 5j). 앱 안 러너의 Moda가 이 컴퓨터의 손을 서버를 거치지 않고 부른다.
// 127.0.0.1의 아무 포트 · 앱이 켜질 때마다 새 비밀 (러너의 stdin으로만 건넨다). HTTP 하나에 JSON-RPC 하나(스트림 없음).
// 막는 것: 루프백 밖 · Origin이 붙은 요청(웹 페이지) · 비밀이 틀림 · 일 id(X-Moida-Task)가 없음

const BODY_MAX = 1024 * 1024;
const PROTOCOL = '2025-06-18';

export class PcMcp {
  readonly secret = randomBytes(32).toString('base64url');
  private server: Server | null = null;
  private port = 0;
  private opening: Promise<string> | null = null;

  constructor(private readonly tools: PcTools) {}

  /** 러너에 건넬 주소 (열기 전에는 null) */
  get url(): string | null {
    return this.server ? `http://127.0.0.1:${this.port}/mcp` : null;
  }

  start(): Promise<string> {
    this.opening ??= this.open();
    return this.opening;
  }

  private async open(): Promise<string> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((error: Error) => {
        console.warn(`앱 MCP: 요청을 처리하지 못했어요 (${error.message})`);
        if (!res.headersSent) PcMcp.reply(res, 500, null);
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    this.port = (server.address() as AddressInfo).port;
    this.server = server;
    return this.url as string;
  }

  /** 여는 중에 닫아도 다 열린 뒤에 닫는다: 그냥 두면 앞 로그인의 서버가 열린 채 남는다 */
  async stop(): Promise<void> {
    await this.opening?.catch(() => {});
    this.opening = null;
    const server = this.server;
    this.server = null;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!PcMcp.loopback(req.socket.remoteAddress) || req.headers.origin !== undefined)
      return PcMcp.reply(res, 403, null);
    if (!this.authorized(req.headers.authorization)) return PcMcp.reply(res, 401, null);
    if ((req.url ?? '').split('?')[0] !== '/mcp') return PcMcp.reply(res, 404, null);
    if (req.method !== 'POST') return PcMcp.reply(res, 405, null);
    const body = await PcMcp.read(req);
    if (body === null) return PcMcp.reply(res, 413, null);
    let msg: { id?: unknown; method?: unknown; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(body);
    } catch {
      return PcMcp.reply(res, 400, PcMcp.error(null, -32700, 'JSON이 아니에요'));
    }
    const id = msg.id ?? null;
    const method = typeof msg.method === 'string' ? msg.method : '';
    if (method.startsWith('notifications/')) return PcMcp.reply(res, 202, null);
    if (method === 'initialize') {
      const asked = msg.params?.protocolVersion;
      return PcMcp.reply(res, 200, {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: typeof asked === 'string' ? asked : PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: 'moida-pc', version: '1' },
        },
      });
    }
    if (method === 'ping') return PcMcp.reply(res, 200, { jsonrpc: '2.0', id, result: {} });
    // 러너가 남이 쓴 글이 깨운 차례(새것 8p장 · 상대의 말 5z-3장)에 붙이는 머리글: 읽기 도구만
    const by = req.headers['x-moida-read'];
    const read = by === undefined ? null : by === 'reply' ? 'reply' : 'arrive';
    if (method === 'tools/list') {
      const tools = this.tools.list(read);
      return PcMcp.reply(res, 200, { jsonrpc: '2.0', id, result: { tools } });
    }
    if (method !== 'tools/call')
      return PcMcp.reply(res, 200, PcMcp.error(id, -32601, `모르는 메서드예요: ${method}`));
    const task = req.headers['x-moida-task'];
    if (typeof task !== 'string' || !/^[0-9a-f-]{36}$/i.test(task))
      return PcMcp.reply(res, 200, PcMcp.error(id, -32602, '일 id(X-Moida-Task)가 없어요'));
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};
    if (typeof name !== 'string' || typeof args !== 'object' || args === null)
      return PcMcp.reply(res, 200, PcMcp.error(id, -32602, 'name · arguments가 필요해요'));
    const given = args as Record<string, unknown>;
    const result = await this.tools.call(task.toLowerCase(), name, given, read);
    return PcMcp.reply(res, 200, { jsonrpc: '2.0', id, result });
  }

  private authorized(header: string | undefined): boolean {
    const given = Buffer.from(header ?? '');
    const want = Buffer.from(`Bearer ${this.secret}`);
    return given.length === want.length && timingSafeEqual(given, want);
  }

  static loopback(address: string | undefined): boolean {
    return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  }

  /** 본문 (1MB를 넘으면 null) */
  private static read(req: IncomingMessage): Promise<string | null> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > BODY_MAX) {
          resolve(null);
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private static error(id: unknown, code: number, message: string): object {
    return { jsonrpc: '2.0', id, error: { code, message } };
  }

  private static reply(res: ServerResponse, status: number, body: object | null): void {
    if (body === null) {
      res.writeHead(status).end();
      return;
    }
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }
}
