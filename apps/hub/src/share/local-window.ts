import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import { PcMcp } from '../local/pc-mcp';

/** 창구의 길 하나: 본문을 받아 답할 JSON을 준다. 모양이 틀리면 null (400) */
export type WindowRoute = (body: string) => Promise<object | null>;

/**
 * 사람의 AI 도구에 넣은 스크립트가 앱에 묻는 창구 (docs/세션.md 11장 · docs/허브.md 5v).
 * 127.0.0.1의 아무 포트이고, 켤 때마다 새 비밀을 사용자만 읽는 파일(0600)에 주소와 함께 적는다. 끄면 파일도 지운다.
 * 쓰임마다 창구와 비밀을 따로 둔다: 하나가 새어도 다른 일은 못 한다.
 * 막는 것: 루프백 밖 · Origin이 붙은 요청(웹 페이지) · 틀린 비밀 · 큰 본문
 */
export class LocalWindow {
  private static readonly BODY_MAX = 64 * 1024;
  private server: Server | null = null;
  private secret = '';

  constructor(
    /** 스크립트가 읽는 자리 파일 */
    private readonly file: string,
    /** 길 → 답. 첫 길을 자리 파일의 주소로 적는다 */
    private readonly routes: ReadonlyMap<string, WindowRoute>,
  ) {}

  async open(): Promise<void> {
    if (this.server) return;
    this.secret = randomBytes(32).toString('base64url');
    const server = createServer((req, res) => {
      this.handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
      });
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve());
    });
    if (this.server !== server) return;
    const [first] = this.routes.keys();
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${first}`;
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ url, secret: this.secret }), {
      mode: 0o600,
    });
    renameSync(`${this.file}.tmp`, this.file);
  }

  close(): void {
    const server = this.server;
    if (!server) return;
    this.server = null;
    rmSync(this.file, { force: true });
    server.close();
    server.closeAllConnections();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!PcMcp.loopback(req.socket.remoteAddress) || req.headers.origin !== undefined)
      return void res.writeHead(403).end();
    if (!this.authorized(req.headers.authorization)) return void res.writeHead(401).end();
    const route = req.method === 'POST' ? this.routes.get(req.url ?? '') : undefined;
    if (!route) return void res.writeHead(404).end();
    const reply = await route(await LocalWindow.body(req));
    if (reply === null) return void res.writeHead(400).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
  }

  private authorized(header: string | undefined): boolean {
    const given = Buffer.from(header ?? '');
    const want = Buffer.from(`Bearer ${this.secret}`);
    return given.length === want.length && timingSafeEqual(given, want);
  }

  private static async body(req: IncomingMessage): Promise<string> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > LocalWindow.BODY_MAX) return '';
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
}
