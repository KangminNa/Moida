import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** 받은 요청 하나 (시험이 본다) */
export class FakeGithubCall {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly authorization: string,
    readonly body: Record<string, unknown> | null,
  ) {}
}

// 시험용 GitHub REST (러너의 ForgePulls가 쓰는 PR 세 갈래만): 열린 PR 찾기 · 열기 · 본문 고치기.
// forgejo로 띄우면 Forgejo처럼: 토큰 머리글이 token, 목록은 head로 거르지 않고 head.ref를 싣는다 (Moida 2 S2).
// 이 컴퓨터의 127.0.0.1에서만 열고, 받은 요청을 남긴다. 토큰은 확인만 한다 (틀리면 401).
export class FakeGithubApi {
  readonly calls: FakeGithubCall[] = [];
  private readonly pulls: {
    repo: string;
    number: number;
    head: string;
    base: string;
    body: string;
    draft: boolean;
    merged: boolean;
  }[] = [];

  private constructor(
    private readonly server: Server,
    readonly url: string,
    private readonly token: string,
    private readonly forgejo: boolean,
    /** 저장소(owner/name) · 브랜치의 지금 커밋 (서버의 머지가 승인한 head와 맞춰 본다, Moida 2 S2). 없으면 빈 값 */
    private readonly headOf: (repo: string, branch: string) => string | null,
  ) {}

  /** headOf: 저장소 · 브랜치 → 지금 커밋 (서버의 승인 = 머지가 PR을 읽을 때). PR 번호는 저장소마다 1부터 */
  static async start(
    token: string,
    forge = 'github',
    headOf: (repo: string, branch: string) => string | null = () => null,
  ): Promise<FakeGithubApi> {
    let fake: FakeGithubApi | null = null;
    const server = createServer((req, res) => void fake?.handle(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    fake = new FakeGithubApi(
      server,
      `http://127.0.0.1:${port}`,
      token,
      forge === 'forgejo',
      headOf,
    );
    return fake;
  }

  /** 열린 PR들 (번호 · 브랜치 · draft) */
  get open(): readonly {
    repo: string;
    number: number;
    head: string;
    base: string;
    draft: boolean;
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
    this.calls.push(new FakeGithubCall(req.method ?? '', url.pathname, authorization, body));
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    const expected = this.forgejo ? `token ${this.token}` : `Bearer ${this.token}`;
    if (authorization !== expected) return send(401, { message: 'Bad credentials' });
    // 서버의 승인 = 머지 (Moida 2 S2): draft 풀기(GraphQL) · CI 상태(없음) · PR 읽기 · 머지
    if (req.method === 'POST' && url.pathname === '/graphql') {
      for (const p of this.pulls) p.draft = false;
      return send(200, { data: {} });
    }
    const status = /\/commits\/[0-9a-f]{40}\/(status|check-runs)$/.exec(url.pathname);
    if (status) return send(200, status[1] === 'status' ? { statuses: [] } : { check_runs: [] });
    const merge = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/merge$/.exec(url.pathname);
    if (merge) {
      const pull = this.pulls.find((p) => p.repo === merge[1] && p.number === Number(merge[2]));
      if (!pull) return send(404, { message: 'Not Found' });
      if (pull.draft) return send(405, { message: 'Pull Request is still a draft' });
      pull.merged = true;
      return send(200, { merged: true });
    }
    const match = /^\/repos\/([^/]+)\/([^/]+)\/pulls(?:\/(\d+))?$/.exec(url.pathname);
    if (!match) return send(404, { message: 'Not Found' });
    const [, owner, name, number] = match;
    const repo = `${owner}/${name}`;
    const mine = this.pulls.filter((p) => p.repo === repo);
    const html = (n: number) => `https://github.example/${owner}/${name}/pull/${n}`;
    if (req.method === 'GET' && !number) {
      const head = url.searchParams.get('head') ?? '';
      const found = this.forgejo
        ? mine
        : mine.filter((p) => `${owner}:${p.head}` === head);
      return send(
        200,
        found.map((p) => ({ number: p.number, html_url: html(p.number), head: { ref: p.head } })),
      );
    }
    if (req.method === 'POST' && !number && body) {
      const made = {
        repo,
        number: mine.length + 1,
        head: String(body.head),
        base: String(body.base),
        body: String(body.body ?? ''),
        draft: body.draft === true,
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
        draft: pull.draft,
        node_id: `PR_${pull.number}`,
        head: { ref: pull.head, sha: this.headOf(repo, pull.head) ?? '' },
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
