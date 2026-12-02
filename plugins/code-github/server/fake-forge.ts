import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

// 시험용 저장소 서비스 (Moida 2 S2): ForgeGateway가 부르는 PR 읽기 · CI 상태 · 머지 · GitHub GraphQL(draft 풀기)만.
// GitHub(Bearer)와 Forgejo(token) 머리글을 모두 받고, 머지한 것을 남긴다. 127.0.0.1에서만 연다
export class FakeForge {
  /** PR 번호 → head · draft · 닫힘 */
  readonly pulls = new Map<number, { sha: string; draft: boolean; merged: boolean }>();
  /** 커밋 → CI 상태들 (success · pending · failure) */
  readonly statuses = new Map<string, string[]>();
  /** 머지한 것: [방법, 번호, sha] */
  readonly merged: [string, number, string][] = [];
  readonly readied: string[] = [];
  private server: Server | null = null;
  url = '';

  constructor(private readonly token: string) {}

  async start(): Promise<string> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this.url;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const body = (text ? JSON.parse(text) : {}) as Json;
    const send = (status: number, value: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    const auth = String(req.headers.authorization ?? '');
    if (auth !== `Bearer ${this.token}` && auth !== `token ${this.token}`)
      return send(401, { message: 'Bad credentials' });
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (req.method === 'POST' && path === '/graphql') {
      this.readied.push(String((body.variables as Json | undefined)?.id ?? ''));
      for (const pull of this.pulls.values()) pull.draft = false;
      return send(200, { data: {} });
    }
    const status = /\/commits\/([0-9a-f]{40})\/(status|check-runs)$/.exec(path);
    if (status) {
      const states = this.statuses.get(status[1] ?? '') ?? [];
      return status[2] === 'status'
        ? send(200, { statuses: states.map((state) => ({ state })) })
        : send(200, { check_runs: [] });
    }
    const pull = /\/pulls\/(\d+)(\/merge)?$/.exec(path);
    const found = pull ? this.pulls.get(Number(pull[1])) : undefined;
    if (!pull || !found) return send(404, { message: 'Not Found' });
    if (!pull[2])
      return send(200, {
        state: found.merged ? 'closed' : 'open',
        merged: found.merged,
        draft: found.draft,
        node_id: `PR_${pull[1]}`,
        head: { sha: found.sha },
      });
    if (found.draft) return send(405, { message: 'Pull Request is still a draft' });
    const sha = String(body.sha ?? body.head_commit_id ?? '');
    if (sha !== found.sha) return send(409, { message: 'Head branch was modified' });
    found.merged = true;
    this.merged.push([String(body.merge_method ?? body.Do), Number(pull[1]), sha]);
    return send(200, { merged: true });
  }
}
