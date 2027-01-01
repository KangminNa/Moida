import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';

// 개발용 앱 화면 (`main.ts preview`, docs/허브.md 8d장). Tauri 없이 같은 앱 화면을 브라우저로 연다.
// 127.0.0.1에만 열고, 실행마다 새 토큰을 쓴다. Host가 다르면(DNS rebinding) 막고, 보내기는 토큰 머리 + 같은 Origin만.
// 배포판(Tauri)에는 이 서버가 없다: 표준 입출력으로만 이야기한다

const APP_DIR = join(__dirname, '..', 'app');
const FILES: Readonly<Record<string, string>> = {
  '/': 'index.html',
  '/app.css': 'app.css',
  '/app.js': 'app.js',
  '/photos.js': 'photos.js',
  '/paste.js': 'paste.js',
  '/tune.js': 'tune.js',
  '/talk.js': 'talk.js',
  '/commands.js': 'commands.js',
  '/share.js': 'share.js',
  '/handoff.js': 'handoff.js',
  '/auto.js': 'auto.js',
  '/teach.js': 'teach.js',
  '/connect.js': 'connect.js',
  '/walks.js': 'walks.js',
  '/todos.js': 'todos.js',
  '/works.js': 'works.js',
  '/jobs.js': 'jobs.js',
  '/rivals.js': 'rivals.js',
  '/tabs.js': 'tabs.js',
  '/notes.js': 'notes.js',
  '/note-view.js': 'note-view.js',
  '/code.js': 'code.js',
  '/shots.js': 'shots.js',
  '/live.js': 'live.js',
  '/pane.js': 'pane.js',
  '/trail.js': 'trail.js',
  '/frame.js': 'frame.js',
  '/theme.js': 'theme.js',
  '/place.js': 'place.js',
  '/add-project.js': 'add-project.js',
  '/ship.js': 'ship.js',
  '/side.js': 'side.js',
  '/links.js': 'links.js',
  '/mask.js': 'mask.js',
  '/direct.js': 'direct.js',
  '/overlap.js': 'overlap.js',
  '/page.js': 'page.js',
  '/seat.js': 'seat.js',
  '/sheets.js': 'sheets.js',
  '/labels.js': 'labels.js',
  '/maps.js': 'maps.js',
  '/bar-key.js': 'bar-key.js',
  '/answer.js': 'answer.js',
  '/own.js': 'own.js',
  '/setup.js': 'setup.js',
  '/steps.js': 'steps.js',
  '/od.js': 'od.js',
  '/od-pixel.js': 'od-pixel.js',
  '/people.js': 'people.js',
  '/waits.js': 'waits.js',
};
const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
};
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** 껍데기의 MAX_LINE(tauri/src/main.rs)과 같다 */
const BODY_MAX = 64 * 1024;

export class AppPreview {
  readonly token = randomBytes(24).toString('hex');
  private server: Server | null = null;
  private port = 0;

  constructor(
    private readonly bridge: AppBridge,
    private readonly commands: AppCommands,
    private readonly dir = APP_DIR,
  ) {}

  /** 열고 화면 주소를 돌려준다 (토큰은 #뒤라 서버 기록에 남지 않는다) */
  async listen(port = 0): Promise<string> {
    const server = createServer((req, res) => this.handle(req, res));
    this.server = server;
    await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    this.port = (server.address() as AddressInfo).port;
    return `${this.origin}/#t=${this.token}`;
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  close(): void {
    this.server?.closeAllConnections();
    this.server?.close();
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    if (req.headers.host !== `127.0.0.1:${this.port}`) {
      AppPreview.end(res, 403);
      return;
    }
    const url = new URL(req.url ?? '/', this.origin);
    if (req.method === 'GET' && url.pathname === '/events') {
      if (url.searchParams.get('t') !== this.token) {
        AppPreview.end(res, 403);
        return;
      }
      this.events(req, res);
      return;
    }
    if (req.method === 'POST' && url.pathname === '/send') {
      this.send(req, res);
      return;
    }
    const file = req.method === 'GET' ? FILES[url.pathname] : undefined;
    if (!file) {
      AppPreview.end(res, 404);
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[file.split('.').pop() ?? ''] ?? 'text/plain',
      'content-security-policy': CSP,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    res.end(readFileSync(join(this.dir, file)));
  }

  /** core → 화면: Server-Sent Events, 한 줄이 이벤트 하나 */
  private events(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    const detach = this.bridge.attach((line) => res.write(`data: ${line.trimEnd()}\n\n`));
    req.on('close', detach);
  }

  /** 화면 → core: 토큰 머리와 같은 Origin, JSON 한 줄 (64KB까지) */
  private send(req: IncomingMessage, res: ServerResponse): void {
    const bad =
      req.headers['x-hub-token'] !== this.token || req.headers.origin !== this.origin
        ? 403
        : String(req.headers['content-type'] ?? '').startsWith('application/json')
          ? 0
          : 415;
    if (bad) {
      AppPreview.end(res, bad);
      return;
    }
    let body = '';
    let over = false;
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > BODY_MAX) over = true;
    });
    req.on('end', () => {
      if (over) {
        AppPreview.end(res, 413);
        return;
      }
      this.bridge.receive(body, this.commands);
      AppPreview.end(res, 204);
    });
  }

  private static end(res: ServerResponse, status: number): void {
    res.writeHead(status, { 'cache-control': 'no-store' });
    res.end();
  }
}
