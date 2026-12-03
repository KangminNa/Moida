import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

/** 커밋 상태 하나 (Forgejo 커밋 상태의 칸 중 쓰는 것). 글자 하나면 context 'ci', target_url 없음 */
type FakeStatus = string | { state: string; context: string; target_url?: string };

// 테스트용 Forgejo (Moida 2 S2 · D3): ForgeGateway가 부르는 PR 읽기 · 커밋 상태 · 머지만.
// 토큰 머리글(token)을 확인하고, 머지한 것을 남긴다. 127.0.0.1에서만 연다
export class FakeForge {
  /** PR 번호 → head · 닫힘 */
  readonly pulls = new Map<number, { sha: string; merged: boolean }>();
  /** 커밋 → CI 상태들 (success · pending · failure, 미리 보기는 context에 preview) */
  readonly statuses = new Map<string, FakeStatus[]>();
  /** 머지한 것: [방법, 번호, sha] */
  readonly merged: [string, number, string][] = [];
  /** 커밋 상태를 읽은 sha들 */
  readonly checked: string[] = [];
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
    if (String(req.headers.authorization ?? '') !== `token ${this.token}`)
      return send(401, { message: 'Bad credentials' });
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const status = /\/commits\/([0-9a-f]{40})\/status$/.exec(path);
    if (status) {
      const sha = status[1] ?? '';
      this.checked.push(sha);
      const statuses = (this.statuses.get(sha) ?? []).map((s) =>
        typeof s === 'string' ? { state: s, context: 'ci' } : s,
      );
      return send(200, { statuses });
    }
    const pull = /\/pulls\/(\d+)(\/merge)?$/.exec(path);
    const found = pull ? this.pulls.get(Number(pull[1])) : undefined;
    if (!pull || !found) return send(404, { message: 'Not Found' });
    if (!pull[2])
      return send(200, {
        state: found.merged ? 'closed' : 'open',
        merged: found.merged,
        head: { sha: found.sha },
      });
    const sha = String(body.head_commit_id ?? '');
    if (sha !== found.sha) return send(409, { message: 'Head branch was modified' });
    found.merged = true;
    this.merged.push([String(body.Do), Number(pull[1]), sha]);
    return send(200, {});
  }
}
