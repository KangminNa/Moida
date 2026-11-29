import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { QaApp } from './qa-app';
import { QA_LIBRARY } from './qa-library';
import { QaRefused, QaStore, QaWho } from './qa-store';
import { ShotSite } from './shot-site';

/** 함수 한 번 부른 기록: ok · error(함수가 실패) · untested(Deno가 없어 돌리지 못함) · refused(부를 수 없는 사람) */
export class QaCall {
  constructor(
    readonly name: string,
    readonly outcome: 'ok' | 'error' | 'untested' | 'refused',
  ) {}
}

// 앱 QA의 웹 서버 (2026-11-29, docs/스토어.md 16장). 127.0.0.1의 빈 포트에서 QA 동안만 뜬다.
//   묶음의 파일 (ShotSite와 같은 규칙), _/moida.js는 QA_LIBRARY
//   /_qa/api/…   화면의 moida.js가 부르는 곳: me · login · logout · data(표) · fn(함수: 몰래 돌리는 드라이버가 가로채 Deno로 돌린다.
//                여기까지 오면 Deno가 없는 것이라 untested)
//   /api/fn/…    함수 안 moida(sdk.js)가 부르는 곳 (서버의 api/fn과 같은 길): 호출 토큰의 사람 · 길(fn:<이름>)로 데이터
//   /_qa/ctl/…   드라이버만 (x-qa-key): 사람 바꾸기 · 기록 읽기 · 함수 토큰 · 함수 파일 · 함수 결과
export class QaSite {
  readonly key = randomBytes(16).toString('hex');
  readonly calls: QaCall[] = [];
  private member: string | null = null;
  private readonly tokens = new Map<string, { who: QaWho; via: string }>();
  private server: Server | null = null;
  origin = '';

  constructor(
    private readonly app: QaApp,
    readonly store: QaStore,
    private readonly files: ReadonlyMap<string, Buffer>,
    private readonly known: ReadonlySet<string>,
    /** 함수 칸의 run.js · sdk.js (없으면 함수를 돌리지 못한다) */
    private readonly runtime: { run: string; sdk: string } | null,
  ) {}

  async open(): Promise<void> {
    const server = createServer((req, res) => {
      this.route(req, res).catch((error) => QaSite.send(res, 500, { message: String(error) }));
    });
    await new Promise<void>((done, fail) => {
      server.once('error', fail);
      server.listen(0, '127.0.0.1', () => done());
    });
    this.server = server;
    this.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }

  /** 답을 보낸 뒤 true (모든 길이 답을 보냈는지 타입으로 본다) */
  private async route(req: IncomingMessage, res: ServerResponse): Promise<true> {
    const url = new URL(req.url ?? '/', 'http://qa');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    if (path.startsWith('/_qa/ctl/')) {
      if (req.headers['x-qa-key'] !== this.key) return QaSite.send(res, 403, { message: 'no' });
      return this.control(path.slice(9), method, await QaSite.body(req), res);
    }
    if (path.startsWith('/_qa/api/'))
      return this.api(
        path.slice(9),
        method,
        url,
        await QaSite.body(req),
        new QaWho(this.member),
        'direct',
        res,
      );
    if (path.startsWith('/api/fn/')) {
      const token = String(req.headers.authorization ?? '').replace(/^Bearer /, '');
      const held = this.tokens.get(token);
      if (held === undefined) return QaSite.send(res, 401, { message: '호출 토큰이 없어요' });
      if (!path.startsWith('/api/fn/data/'))
        return QaSite.send(res, 404, { message: 'QA에서는 모듈을 부르지 않아요' });
      return this.api(path.slice(8), method, url, await QaSite.body(req), held.who, held.via, res);
    }
    const name = ShotSite.nameOf(req.url ?? '/');
    if (name === '_/moida.js' || name === '_/cairn.js')
      return QaSite.raw(res, 200, QA_LIBRARY, 'text/javascript; charset=utf-8');
    if (name.startsWith('functions/') || name.startsWith('qa/'))
      return QaSite.raw(res, 404, 'not found', 'text/plain');
    const body = this.files.get(name);
    if (body !== undefined) return QaSite.raw(res, 200, body, ShotSite.typeOf(name));
    if (this.known.has(name)) return QaSite.raw(res, 200, '', ShotSite.typeOf(name));
    return QaSite.raw(res, 404, 'not found', 'text/plain');
  }

  /** 화면 · 함수의 데이터 · 회원 요청 */
  private api(
    rest: string,
    method: string,
    url: URL,
    body: unknown,
    who: QaWho,
    via: string,
    res: ServerResponse,
  ): true {
    const [head, table, id] = rest.split('/').map(decodeURIComponent);
    try {
      if (head === 'me') return QaSite.send(res, 200, this.me());
      if (head === 'login' && method === 'POST') {
        this.member = QaStore.A;
        return QaSite.send(res, 200, this.me());
      }
      if (head === 'logout' && method === 'POST') {
        this.member = null;
        return QaSite.send(res, 204, null);
      }
      if (head === 'fn') {
        this.calls.push(new QaCall(table ?? '', 'untested'));
        return QaSite.send(res, 200, {
          result: 'untested',
          error: 'QA에서 함수를 돌리지 못했어요 (Deno 없음)',
        });
      }
      if (head !== 'data' || !table) return QaSite.send(res, 404, { message: '없는 주소예요' });
      if (method === 'GET') {
        const filters: [string, string, string][] = [];
        for (const [k, v] of url.searchParams)
          if (!['order', 'limit', 'offset'].includes(k)) {
            const dot = v.indexOf('.');
            filters.push([k, v.slice(0, dot), v.slice(dot + 1)]);
          }
        const limit = Number(url.searchParams.get('limit') ?? 30);
        const offset = Number(url.searchParams.get('offset') ?? 0);
        return QaSite.send(
          res,
          200,
          this.store.list(table, who, {
            filters,
            order: url.searchParams.get('order'),
            limit,
            offset,
          }),
        );
      }
      if (method === 'POST') return QaSite.send(res, 201, this.store.insert(table, body, who, via));
      if (method === 'PATCH' && id)
        return QaSite.send(res, 200, this.store.update(table, id, body, who, via));
      if (method === 'DELETE' && id)
        return QaSite.send(res, 200, this.store.delete(table, id, who, via));
      return QaSite.send(res, 405, { message: '모르는 요청이에요' });
    } catch (error) {
      if (error instanceof QaRefused)
        return QaSite.send(res, error.status, { message: error.message });
      throw error;
    }
  }

  private control(what: string, method: string, body: unknown, res: ServerResponse): true {
    const b = (body ?? {}) as Record<string, unknown>;
    if (what === 'as' && method === 'POST') {
      this.member = b.who === 'A' ? QaStore.A : b.who === 'B' ? QaStore.B : null;
      return QaSite.send(res, 200, { member: this.member });
    }
    if (what === 'log')
      return QaSite.send(res, 200, { writes: this.store.writes, calls: this.calls });
    if (what === 'fn-files') {
      const files: Record<string, string> = {};
      for (const [name, data] of this.files)
        if (name.startsWith('functions/')) files[name] = data.toString('utf8');
      return QaSite.send(res, 200, { files, runtime: this.runtime });
    }
    if (what === 'fn-token' && method === 'POST') {
      const name = String(b.name ?? '');
      const spec = this.app.functions.get(name);
      const member = this.member;
      const callable =
        spec !== undefined &&
        (spec.call === 'visitor' || (spec.call === 'member' && member !== null));
      if (!callable || spec === undefined) {
        this.calls.push(new QaCall(name, 'refused'));
        return QaSite.send(res, 404, { message: `부를 수 없는 함수예요: ${name}` });
      }
      const token = randomBytes(16).toString('hex');
      this.tokens.set(token, {
        who: new QaWho(spec.asApp ? null : member, spec.asApp),
        via: `fn:${name}`,
      });
      return QaSite.send(res, 200, {
        token,
        member: member && { id: member },
        server: this.origin,
      });
    }
    if (what === 'fn-done' && method === 'POST') {
      const outcome = b.outcome === 'ok' ? 'ok' : b.outcome === 'untested' ? 'untested' : 'error';
      this.calls.push(new QaCall(String(b.name ?? ''), outcome));
      return QaSite.send(res, 204, null);
    }
    return QaSite.send(res, 404, { message: '없는 주소예요' });
  }

  private me(): object {
    const m = this.member;
    if (m === null) return { member: null };
    const who = m === QaStore.A ? 'A' : 'B';
    return { member: { id: m, nickname: `테스트 ${who}`, loginId: `qa_${who.toLowerCase()}` } };
  }

  private static async body(req: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 1024 * 1024) return null;
      chunks.push(chunk as Buffer);
    }
    if (chunks.length === 0) return undefined;
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return null;
    }
  }

  private static send(res: ServerResponse, status: number, body: unknown): true {
    if (status !== 204)
      return QaSite.raw(res, status, JSON.stringify(body), 'application/json; charset=utf-8');
    res.writeHead(204).end();
    return true;
  }

  private static raw(
    res: ServerResponse,
    status: number,
    body: Buffer | string,
    type: string,
  ): true {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
    return true;
  }
}
