import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** 받은 요청 하나 (테스트가 본다) */
export class FakeForgeCall {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly authorization: string,
    readonly body: Record<string, unknown> | null,
  ) {}
}

// 테스트용 GitHub REST (러너의 ForgePulls와 서버의 승인 = 머지가 쓰는 것만, 검색 S8 (f)):
// 열린 PR 찾기(head=owner:브랜치) · 열기 · 본문 고치기 · PR 읽기 · 커밋 상태 · check run(둘 다 없음) · 머지(PUT).
// 이 컴퓨터의 127.0.0.1에서만 열고, 받은 요청을 남긴다. 토큰은 확인만 한다 (틀리면 401).
export class FakeForgeApi {
  readonly calls: FakeForgeCall[] = [];
  private readonly pulls: {
    repo: string;
    number: number;
    head: string;
    base: string;
    body: string;
    merged: boolean;
  }[] = [];

  private constructor(
    private readonly server: Server,
    readonly url: string,
    private readonly token: string,
    /** 저장소(owner/name) · 브랜치의 지금 커밋 (서버의 머지가 승인한 head와 맞춰 본다). 없으면 빈 값 */
    private readonly headOf: (repo: string, branch: string) => string | null,
  ) {}

  /** headOf: 저장소 · 브랜치 → 지금 커밋 (서버의 승인 = 머지가 PR을 읽을 때). PR 번호는 저장소마다 1부터 */
  static async start(
    token: string,
    headOf: (repo: string, branch: string) => string | null = () => null,
  ): Promise<FakeForgeApi> {
    let fake: FakeForgeApi | null = null;
    const server = createServer((req, res) => void fake?.handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    fake = new FakeForgeApi(server, `http://127.0.0.1:${port}`, token, headOf);
    return fake;
  }

  /** 연 PR들 */
  get open(): readonly {
    repo: string;
    number: number;
    head: string;
    base: string;
    merged: boolean;
  }[] {
    return this.pulls;
  }

  close(): void {
    this.server.close();
    this.server.closeAllConnections();
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const authorization = String(req.headers.authorization ?? '');
    this.calls.push(new FakeForgeCall(req.method ?? '', url.pathname, authorization, body));
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (authorization !== `Bearer ${this.token}`) return send(401, { message: 'Bad credentials' });
    if (/\/commits\/[0-9a-f]{40}\/status$/.test(url.pathname))
      return send(200, { state: '', statuses: [] });
    if (/\/commits\/[0-9a-f]{40}\/check-runs$/.test(url.pathname))
      return send(200, { total_count: 0, check_runs: [] });
    if (/\/commits\/[0-9a-f]{40}\/check-suites$/.test(url.pathname))
      return send(200, { total_count: 0, check_suites: [] });
    const merge = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/merge$/.exec(url.pathname);
    if (merge && req.method === 'PUT') {
      const pull = this.pulls.find((p) => p.repo === merge[1] && p.number === Number(merge[2]));
      if (!pull) return send(404, { message: 'Not Found' });
      pull.merged = true;
      return send(200, {});
    }
    const match = /^\/repos\/([^/]+)\/([^/]+)\/pulls(?:\/(\d+))?$/.exec(url.pathname);
    if (!match) return send(404, { message: 'Not Found' });
    const [, owner, name, number] = match;
    const repo = `${owner}/${name}`;
    const mine = this.pulls.filter((p) => p.repo === repo);
    const html = (n: number) => `https://forge.example/${owner}/${name}/pulls/${n}`;
    if (req.method === 'GET' && !number) {
      const head = url.searchParams.get('head');
      const open = mine.filter((p) => !p.merged && (!head || head === `${owner}:${p.head}`));
      return send(
        200,
        open.map((p) => ({ number: p.number, html_url: html(p.number), head: { ref: p.head } })),
      );
    }
    if (req.method === 'POST' && !number && body) {
      const made = {
        repo,
        number: mine.length + 1,
        head: String(body.head),
        base: String(body.base),
        body: String(body.body ?? ''),
        merged: false,
      };
      this.pulls.push(made);
      return send(201, { number: made.number, html_url: html(made.number) });
    }
    if (req.method === 'GET' && number) {
      const pull = mine.find((p) => p.number === Number(number));
      if (!pull) return send(404, { message: 'Not Found' });
      return send(200, {
        number: pull.number,
        state: pull.merged ? 'closed' : 'open',
        merged: pull.merged,
        head: { ref: pull.head, sha: this.headOf(repo, pull.head) ?? '' },
        base: { ref: pull.base },
      });
    }
    if (req.method === 'PATCH' && number && body) {
      const pull = mine.find((p) => p.number === Number(number));
      if (!pull) return send(404, { message: 'Not Found' });
      pull.body = String(body.body ?? pull.body);
      return send(200, { number: pull.number, html_url: html(pull.number) });
    }
    send(405, { message: 'Method Not Allowed' });
  }
}
