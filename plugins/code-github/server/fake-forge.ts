import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;

/** 커밋 상태 하나 (GitHub 커밋 상태의 칸 중 쓰는 것). 글자 하나면 context 'ci', target_url 없음 */
type FakeStatus = string | { state: string; context: string; target_url?: string };

// 테스트용 GitHub REST (검색 S8 (f)): ForgeGateway가 부르는 PR 읽기 · 커밋 상태 · check run · 머지만.
// 토큰 머리글(Bearer)을 확인하고, 머지한 것을 남긴다. 127.0.0.1에서만 연다
export class FakeForge {
  /** PR 번호 → head · 닫힘. ref · title이 없으면 정해 둔 글 */
  readonly pulls = new Map<
    number,
    { sha: string; merged: boolean; ref?: string; base?: string; title?: string }
  >();
  /** 커밋 → CI 상태들 (success · pending · failure, 미리 보기는 context에 preview) */
  readonly statuses = new Map<string, FakeStatus[]>();
  /** 커밋 → GitHub Actions의 check run들 */
  readonly runs = new Map<
    string,
    {
      name: string;
      status: string;
      conclusion: string | null;
      details_url?: string;
      [more: string]: unknown;
    }[]
  >();
  /** 커밋 → 검사 묶음(check suite)들. 없으면 그 커밋의 check run으로 셈한 하나 */
  readonly suites = new Map<
    string,
    {
      status: string;
      latest_check_runs_count: number;
      conclusion?: string;
      app?: { slug: string };
    }[]
  >();
  /** Actions 작업 → 로그 글 (O6a). 없으면 403 (토큰에 Actions 읽기가 없음) */
  readonly logs = new Map<string, string>();
  /** check run → 주석들 */
  readonly annotations = new Map<string, Json[]>();
  /** 사람이 머지하지 않고 닫은 PR */
  readonly closed = new Set<number>();
  /** 머지한 것: [방법, 번호, sha] */
  readonly merged: [string, number, string][] = [];
  /** 토큰으로 보이는 저장소 (GET /user/repos, GitHub의 칸 그대로) */
  readonly repos: Json[] = [];
  /** 커밋 상태를 읽은 sha들 */
  readonly checked: string[] = [];
  /** PR 번호 → diff 글  */
  readonly diffs = new Map<number, string>();
  /** PR 번호 → 바뀐 파일 (GitHub의 칸 그대로) */
  readonly files = new Map<number, Json[]>();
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
  /** 가지 → head 커밋. 여기 있는 가지로만 PR을 연다 (POST pulls) */
  readonly branches = new Map<string, string>();
  /** 연 PR들 (POST pulls의 본문과 번호) */
  readonly opened: Json[] = [];
  /** PR 번호 → 리뷰 의견 (GraphQL의 칸 그대로, O6b). 스레드의 말은 comments 하나에 */
  readonly opinions = new Map<number, { threads: Json[]; reviews: Json[]; comments: Json[] }>();
  /** 기준 브랜치와 충돌하는 PR (O6c). 셈하는 중이면 unknown */
  readonly mergeable = new Map<number, 'CONFLICTING' | 'UNKNOWN'>();
  /** 올라온 답글: [스레드나 PR의 id, 글] */
  readonly replies: [string, string][] = [];
  /** 답글을 받고도 답하지 않는다 (연결이 끊긴 것처럼) */
  dropReply = false;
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
    if (path === '/graphql') {
      const data = this.graphql(String(body.query), body.variables as Json);
      return this.dropReply && String(body.query).startsWith('mutation')
        ? send(502, { message: 'Bad Gateway' })
        : send(200, data);
    }
    const own = this.ownRepos(req.method ?? 'GET', path, body);
    if (own) return send(own[0], own[1]);
    const read = this.read(path, address.searchParams);
    if (read) return send(read[0], read[1]);
    const checks = this.checksAt(path, address.searchParams);
    if (checks) return send(200, checks);
    const failure = this.failure(path);
    if (failure) return send(failure[0], failure[1]);
    const review = this.review(req.method ?? 'GET', path, String(req.headers.accept ?? ''));
    if (review) return send(review[0], review[1]);
    const opened = this.openPulls(req.method ?? 'GET', path, address.searchParams, body);
    if (opened) return send(opened[0], opened[1]);
    const pull = /\/pulls\/(\d+)(\/merge)?$/.exec(path);
    const found = pull ? this.pulls.get(Number(pull[1])) : undefined;
    if (!pull || !found) return send(404, { message: 'Not Found' });
    if (!pull[2])
      return send(200, {
        number: Number(pull[1]),
        title: found.title ?? `PR ${pull[1]}`,
        body: '',
        state: found.merged || this.closed.has(Number(pull[1])) ? 'closed' : 'open',
        merged: found.merged,
        head: { sha: found.sha, ref: found.ref ?? 'moida/x' },
        base: { ref: found.base ?? 'main' },
      });
    if (req.method !== 'PUT') return send(405, { message: 'Method Not Allowed' });
    const sha = String(body.sha ?? '');
    if (sha !== found.sha) return send(409, { message: 'Head branch was modified' });
    found.merged = true;
    this.merged.push([String(body.merge_method), Number(pull[1]), sha]);
    return send(200, {});
  }

  /** 리뷰 의견 읽기 · 답글 (O6b). 거절은 GitHub처럼 200에 errors로 */
  private graphql(query: string, at: Json): Json {
    const said = (nodes: unknown) => ({ nodes });
    if (query.startsWith('mutation')) {
      const id = `reply-${this.replies.length}`;
      this.replies.push([String(at.id), String(at.body)]);
      const word = { ...FakeForge.word(id, String(at.body)), viewerDidAuthor: true };
      for (const [number, { threads, comments }] of this.opinions) {
        if (at.id === `pr-${number}`) comments.push(word);
        (threads.find((t) => t.id === at.id)?.comments as Json[] | undefined)?.push(word);
      }
      return query.includes('addComment(')
        ? { data: { addComment: { commentEdge: { node: { id } } } } }
        : { data: { addPullRequestReviewThreadReply: { comment: { id } } } };
    }
    if (query.includes('node(id')) {
      const all = [...this.opinions.values()].flatMap((o) => o.threads);
      const thread = all.find((t) => t.id === at.id);
      return { data: { node: thread ? { comments: said(thread.comments) } : null } };
    }
    const found = this.opinions.get(Number(at.number));
    if (!found)
      return {
        data: { repository: null },
        errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository' }],
      };
    const pullRequest = {
      id: `pr-${at.number}`,
      state: this.closed.has(Number(at.number)) ? 'CLOSED' : 'OPEN',
      headRefOid: this.pulls.get(Number(at.number))?.sha,
      baseRefName: this.pulls.get(Number(at.number))?.base ?? 'main',
      mergeable: this.mergeable.get(Number(at.number)) ?? 'MERGEABLE',
      latestOpinionatedReviews: said(found.reviews),
      reviewThreads: said(
        found.threads.map(({ comments, ...t }) => ({
          ...t,
          comments: said((comments as Json[]).slice(0, 1)),
          first: said((comments as Json[]).slice(0, 1)),
          last: said((comments as Json[]).slice(-20)),
        })),
      ),
      reviews: said(found.reviews),
      comments: said(found.comments),
    };
    return { data: { repository: { pullRequest } } };
  }

  /** 의견의 말 하나 (GraphQL의 칸) */
  static word(id: string, body: string, over: Json = {}): Json {
    return {
      id,
      body,
      createdAt: new Date().toISOString(),
      url: `https://github.com/x#${id}`,
      authorAssociation: 'OWNER',
      author: { login: 'owner1', __typename: 'User' },
      ...over,
    };
  }

  /** 커밋이나 브랜치 하나의 상태 · check run · 검사 묶음. GitHub처럼 쪽으로 나누고 전체 수를 준다. 아니면 null */
  private checksAt(path: string, query: URLSearchParams): Json | null {
    const at = /\/commits\/([^/]+)\/(status|check-runs|check-suites)$/.exec(path);
    if (!at) return null;
    const ref = decodeURIComponent(at[1] ?? '');
    const runs = this.runs.get(ref) ?? [];
    const page = (key: string, rows: readonly unknown[]): Json => {
      const size = Number(query.get('per_page') ?? '30');
      const from = (Number(query.get('page') ?? '1') - 1) * size;
      return { total_count: rows.length, [key]: rows.slice(from, from + size) };
    };
    if (at[2] === 'check-runs') return page('check_runs', runs);
    if (at[2] === 'check-suites') {
      const status = runs.every((r) => r.status === 'completed') ? 'completed' : 'in_progress';
      const own = runs.length > 0 ? [{ status, latest_check_runs_count: runs.length }] : [];
      return page('check_suites', this.suites.get(ref) ?? own);
    }
    this.checked.push(ref);
    const rows = (this.statuses.get(ref) ?? []).map((s) =>
      typeof s === 'string' ? { state: s, context: 'ci' } : s,
    );
    return page('statuses', rows);
  }

  /** 떨어진 검사의 출력 (O6a). 아니면 null */
  private failure(path: string): [number, unknown] | null {
    const job = /\/actions\/jobs\/(\d+)\/logs$/.exec(path);
    if (job) {
      const log = this.logs.get(job[1] ?? '');
      return log === undefined ? [403, { message: 'Resource not accessible' }] : [200, log];
    }
    const notes = /\/check-runs\/(\d+)\/annotations$/.exec(path);
    return notes ? [200, this.annotations.get(notes[1] ?? '') ?? []] : null;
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

  /** 열린 PR 목록 · 열기 (O3b). 아니면 null */
  private openPulls(
    method: string,
    path: string,
    query: URLSearchParams,
    body: Json,
  ): [number, unknown] | null {
    if (!/^\/repos\/[^/]+\/[^/]+\/pulls$/.test(path)) return null;
    const shown = (p: Json) => ({
      number: p.number,
      title: p.title,
      head: { ref: p.head, sha: this.branches.get(String(p.head)) },
      base: { ref: p.base },
    });
    if (method === 'GET') {
      const branch = (query.get('head') ?? '').split(':').slice(1).join(':');
      const base = query.get('base');
      const found = this.opened.filter((p) => p.head === branch && (!base || p.base === base));
      return [200, found.map(shown)];
    }
    const sha = this.branches.get(String(body.head));
    if (!sha) return [422, { message: 'Validation Failed', errors: [{ message: 'head invalid' }] }];
    const made = { ...body, number: 500 + this.opened.length };
    this.opened.push(made);
    this.pulls.set(made.number, { sha, merged: false, base: String(body.base) });
    return [201, shown(made)];
  }

  /** PR 읽기 길: diff · 파일 · 줄 댓글. 아니면 null */
  private review(method: string, path: string, accept: string): [number, unknown] | null {
    const diff = /\/pulls\/(\d+)$/.exec(path);
    if (diff && method === 'GET' && accept.includes('diff'))
      return [200, this.diffs.get(Number(diff[1])) ?? ''];
    const files = /\/pulls\/(\d+)\/files$/.exec(path);
    if (files) return [200, this.files.get(Number(files[1])) ?? []];
    if (/\/pulls\/\d+\/comments$/.test(path)) return [200, []];
    return null;
  }
}
