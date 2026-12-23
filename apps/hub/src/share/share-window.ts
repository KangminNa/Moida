import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import { PcMcp } from '../local/pc-mcp';
import type { PastAnswer, PastCall } from './past-desk';

/** 훅이 묻는 것 하나 */
export interface ContextAsk {
  readonly tool: Tool;
  readonly sessionId: string;
  readonly transcript: string | null;
  readonly cwd: string | null;
  readonly prompt: string;
}

/**
 * 훅 · MCP 스크립트가 앱에 묻는 창구 (docs/세션.md 11장). 답은 글뿐이다.
 *   POST /context (F1) 붙일 글 · POST /past (F2) 지난 세션 찾기 도구 하나
 * 앱의 손을 부르는 로컬 MCP(PcMcp)와 따로 둔다: 이 비밀은 파일에 남으므로 새어도 파일 · 셸에 닿지 못하게.
 * 127.0.0.1의 아무 포트이고, 켤 때마다 새 비밀을 사용자만 읽는 파일(0600)에 주소와 함께 적는다. 끄면 파일도 지운다.
 * 막는 것: 루프백 밖 · Origin이 붙은 요청(웹 페이지) · 틀린 비밀 · 큰 본문
 */
export class ShareWindow {
  private static readonly BODY_MAX = 64 * 1024;
  private server: Server | null = null;
  private secret = '';

  constructor(
    /** 훅이 읽는 자리 파일 (~/.moida/share-window.json) */
    private readonly file: string,
    private readonly answer: (ask: ContextAsk) => Promise<string>,
    private readonly past: (call: PastCall) => Promise<PastAnswer>,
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
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/context`;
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
    if (req.method !== 'POST' || (req.url !== '/context' && req.url !== '/past'))
      return void res.writeHead(404).end();
    const body = await ShareWindow.body(req);
    let reply: object;
    if (req.url === '/past') {
      const call = ShareWindow.callOf(body);
      if (!call) return void res.writeHead(400).end();
      reply = await this.past(call);
    } else {
      const ask = ShareWindow.askOf(body);
      if (!ask) return void res.writeHead(400).end();
      reply = { text: await this.answer(ask).catch(() => '') };
    }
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
      if (size > ShareWindow.BODY_MAX) return '';
      chunks.push(chunk as Buffer);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private static callOf(body: string): PastCall | null {
    try {
      const { tool, name, args, cwd } = JSON.parse(body) as Record<string, unknown>;
      if (tool !== 'claude_code' && tool !== 'codex') return null;
      if (typeof name !== 'string' || !args || typeof args !== 'object') return null;
      return {
        tool,
        name,
        args: args as Record<string, unknown>,
        cwd: typeof cwd === 'string' ? cwd : null,
      };
    } catch {
      return null;
    }
  }

  private static askOf(body: string): ContextAsk | null {
    try {
      const raw = JSON.parse(body) as Record<string, unknown>;
      const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : null);
      const tool = text('tool');
      const sessionId = text('session_id');
      const prompt = text('prompt');
      if (tool !== 'claude_code' && tool !== 'codex') return null;
      if (!sessionId || !/^[A-Za-z0-9_-]{1,100}$/.test(sessionId) || prompt === null) return null;
      return { tool, sessionId, transcript: text('transcript_path'), cwd: text('cwd'), prompt };
    } catch {
      return null;
    }
  }
}
