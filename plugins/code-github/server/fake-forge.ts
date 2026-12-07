import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

/** 커밋 상태 하나 (GitHub 커밋 상태의 칸 중 쓰는 것). 글자 하나면 context 'ci', target_url 없음 */
type FakeStatus = string | { state: string; context: string; target_url?: string };

// 테스트용 GitHub REST (검색 S8 (f)): ForgeGateway가 부르는 PR 읽기 · 커밋 상태 · check run · 머지만.
// 토큰 머리글(Bearer)을 확인하고, 머지한 것을 남긴다. 127.0.0.1에서만 연다
export class FakeForge {
  /** PR 번호 → head · 닫힘 */
  readonly pulls = new Map<number, { sha: string; merged: boolean }>();
  /** 커밋 → CI 상태들 (success · pending · failure, 미리 보기는 context에 preview) */
  readonly statuses = new Map<string, FakeStatus[]>();
  /** 커밋 → GitHub Actions의 check run들 */
  readonly runs = new Map<
    string,
    { name: string; status: string; conclusion: string | null; details_url?: string }[]
  >();
  /** 머지한 것: [방법, 번호, sha] */
  readonly merged: [string, number, string][] = [];
  /** 토큰으로 보이는 저장소 (GET /user/repos, GitHub의 칸 그대로) */
  readonly repos: Json[] = [];
  /** 커밋 상태를 읽은 sha들 */
  readonly checked: string[] = [];
  /** PR 번호 → diff 글 (K3b-2 검토) */
  readonly diffs = new Map<number, string>();
  /** PR 번호 → 바뀐 파일 (GitHub의 칸 그대로) */
  readonly files = new Map<number, Json[]>();
  /** 올라온 리뷰: [PR 번호, 본문(JSON)] */
  readonly reviews: [number, Json][] = [];
  /** 요약 댓글: 댓글 id → [PR 번호, 본문] */
  readonly comments = new Map<number, [number, string]>();
  /** 가지 → 트리 (git/trees의 tree 칸 그대로, 2026-12-07 repo_tree) */
  readonly trees = new Map<string, Json[]>();
  /** "<가지>:<경로>" → 파일 글 (repo_read) */
  readonly contents = new Map<string, string>();
  /** 코드 검색의 답 (search/code의 items 그대로) · 받은 검색어 */
  readonly searchItems: Json[] = [];
  readonly searched: string[] = [];
  /** 토큰 주인의 login (GET /user, 저장소 만들기) */
  login = 'owner1';
  /** 저장소 만들기를 403으로 거절한다 (토큰에 Administration 쓰기가 없음) */
  denyCreate = false;
  /** 만든 저장소의 본문 (POST /user/repos) */
  readonly created: Json[] = [];
  /** 줄 댓글이 있는 리뷰를 422로 거절한다 (줄이 diff 밖) */
  rejectLines = false;
  private nextId = 1000;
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
      // diff는 글 그대로, 나머지는 JSON
      const raw = typeof value === 'string';
      res.writeHead(status, { 'content-type': raw ? 'text/plain' : 'application/json' });
      res.end(raw ? value : JSON.stringify(value));
    };
    if (String(req.headers.authorization ?? '') !== `Bearer ${this.token}`)
      return send(401, { message: 'Bad credentials' });
    const address = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = address.pathname;
    if (path === '/user/repos' && req.method === 'GET') {
      const page = Number(address.searchParams.get('page') ?? '1');
      const size = Number(address.searchParams.get('per_page') ?? '30');
      return send(200, this.repos.slice((page - 1) * size, page * size));
    }
    const own = this.ownRepos(req.method ?? 'GET', path, body);
    if (own) return send(own[0], own[1]);
    const read = this.read(path, address.searchParams);
    if (read) return send(read[0], read[1]);
    const status = /\/commits\/([0-9a-f]{40})\/status$/.exec(path);
    if (status) {
      const sha = status[1] ?? '';
      this.checked.push(sha);
      const statuses = (this.statuses.get(sha) ?? []).map((s) =>
        typeof s === 'string' ? { state: s, context: 'ci' } : s,
      );
      return send(200, { statuses });
    }
    const runs = /\/commits\/([0-9a-f]{40})\/check-runs$/.exec(path);
    if (runs) return send(200, { check_runs: this.runs.get(runs[1] ?? '') ?? [] });
    const review = this.review(req.method ?? 'GET', path, body, String(req.headers.accept ?? ''));
    if (review) return send(review[0], review[1]);
    const pull = /\/pulls\/(\d+)(\/merge)?$/.exec(path);
    const found = pull ? this.pulls.get(Number(pull[1])) : undefined;
    if (!pull || !found) return send(404, { message: 'Not Found' });
    if (!pull[2])
      return send(200, {
        number: Number(pull[1]),
        title: `PR ${pull[1]}`,
        body: '',
        state: found.merged ? 'closed' : 'open',
        merged: found.merged,
        head: { sha: found.sha, ref: 'moida/x' },
        base: { ref: 'main' },
      });
    if (req.method !== 'PUT') return send(405, { message: 'Method Not Allowed' });
    const sha = String(body.sha ?? '');
    if (sha !== found.sha) return send(409, { message: 'Head branch was modified' });
    found.merged = true;
    this.merged.push([String(body.merge_method), Number(pull[1]), sha]);
    return send(200, {});
  }

  /** 저장소 하나 · 만들기 · 나 (2026-12-07 GitHub 연결을 대화로). 아니면 null */
  private ownRepos(method: string, path: string, body: Json): [number, unknown] | null {
    if (path === '/user') return [200, { login: this.login }];
    const one = /^\/repos\/([^/]+\/[^/]+)$/.exec(path);
    if (one && method === 'GET') {
      const found = this.repos.find((r) => r.full_name === one[1]);
      return found ? [200, found] : [404, { message: 'Not Found' }];
    }
    if (path !== '/user/repos' || method !== 'POST') return null;
    if (this.denyCreate)
      return [403, { message: 'Resource not accessible by personal access token' }];
    const fullName = `${this.login}/${String(body.name)}`;
    if (this.repos.some((r) => r.full_name === fullName))
      return [
        422,
        {
          message: 'Repository creation failed.',
          errors: [{ message: 'name already exists on this account' }],
        },
      ];
    this.created.push(body);
    const made = {
      full_name: fullName,
      html_url: `https://github.com/${fullName}`,
      default_branch: 'main',
      private: body.private === true,
      pushed_at: null,
    };
    this.repos.unshift(made);
    return [201, made];
  }

  /** 저장소 읽기 쪽 길 (2026-12-07): 트리 · 파일(raw) · 코드 검색. 아니면 null */
  private read(path: string, query: URLSearchParams): [number, unknown] | null {
    const tree = /\/git\/trees\/([^/]+)$/.exec(path);
    if (tree) {
      const found = this.trees.get(decodeURIComponent(tree[1] ?? ''));
      return found ? [200, { tree: found, truncated: false }] : [404, { message: 'Not Found' }];
    }
    const file = /\/repos\/[^/]+\/[^/]+\/contents\/(.+)$/.exec(path);
    if (file) {
      const key = `${query.get('ref') ?? ''}:${decodeURIComponent(file[1] ?? '')}`;
      const text = this.contents.get(key);
      return text === undefined ? [404, { message: 'Not Found' }] : [200, text];
    }
    if (path === '/search/code') {
      this.searched.push(query.get('q') ?? '');
      return [200, { total_count: this.searchItems.length, items: this.searchItems }];
    }
    return null;
  }

  /** 검토 쪽 길 (K3b-2): diff · 파일 · 줄 댓글 읽기, COMMENT 리뷰 · 요약 댓글 쓰기. 아니면 null */
  private review(
    method: string,
    path: string,
    body: Json,
    accept: string,
  ): [number, unknown] | null {
    const diff = /\/pulls\/(\d+)$/.exec(path);
    if (diff && method === 'GET' && accept.includes('diff'))
      return [200, this.diffs.get(Number(diff[1])) ?? ''];
    const files = /\/pulls\/(\d+)\/files$/.exec(path);
    if (files) return [200, this.files.get(Number(files[1])) ?? []];
    if (/\/pulls\/\d+\/comments$/.test(path)) return [200, []];
    const reviews = /\/pulls\/(\d+)\/reviews$/.exec(path);
    if (reviews && method === 'POST') {
      if (this.rejectLines && Array.isArray(body.comments) && body.comments.length > 0)
        return [422, { message: 'Line could not be resolved' }];
      this.reviews.push([Number(reviews[1]), body]);
      return [200, { id: this.nextId++ }];
    }
    const made = /\/issues\/(\d+)\/comments$/.exec(path);
    if (made && method === 'POST') {
      const id = this.nextId++;
      this.comments.set(id, [Number(made[1]), String(body.body)]);
      return [201, { id }];
    }
    const edit = /\/issues\/comments\/(\d+)$/.exec(path);
    if (edit && method === 'PATCH') {
      const found = this.comments.get(Number(edit[1]));
      if (!found) return [404, { message: 'Not Found' }];
      this.comments.set(Number(edit[1]), [found[0], String(body.body)]);
      return [200, { id: Number(edit[1]) }];
    }
    return null;
  }
}
