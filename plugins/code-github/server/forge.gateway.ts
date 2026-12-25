import {
  BaseGateway,
  ExternalFailure,
  type PluginCredential,
} from '../../../apps/server/src/plugin-api';

/** 저장소 서비스가 거절함 (권한 · 바뀐 PR · CI 실패). 다시 해도 같다 */
export class ForgeRefused extends Error {}

/** CI 상태: 통과 · 도는 중 · 떨어짐 · CI 없음 */
export type ForgeChecks = 'success' | 'pending' | 'failure' | 'none';

/** 커밋 하나의 CI 상태와 미리 보기 주소 (CI가 남긴 커밋 상태 중 context에 preview가 든 것의 target_url) */
export class ForgeStatus {
  constructor(
    readonly checks: ForgeChecks,
    readonly preview: string | null,
  ) {}
}

/** 토큰으로 볼 수 있는 GitHub 저장소 하나 (새 프로젝트에서 고른다, K3a) */
export class RemoteRepo {
  constructor(
    readonly fullName: string,
    readonly url: string,
    readonly defaultBranch: string,
    readonly isPrivate: boolean,
    readonly pushedAt: string | null,
  ) {}
}

export type Json = Record<string, unknown>;

// 저장소 서비스: GitHub (검색 S8 (f), 2026-12-05: Moida 2 S2의 Forgejo를 그만두고 GitHub REST로 되돌렸다).
// 승인 = 머지: 서버는 승인한 PR의 head가 그대로인지, CI가 통과했는지 보고 squash로 머지한다. 트랜잭션 밖에서만 부른다 (MergeJob · CiJob)
// CI는 커밋 상태(statuses)와 GitHub Actions의 check run을 함께 본다
export class ForgeGateway extends BaseGateway {
  protected readonly name = 'GitHub';
  protected override readonly timeoutMs = 30_000;
  /** https://<호스트>/<owner>/<이름>[.git] */
  private static readonly REPO = /^https?:\/\/[^/@\s]+\/([^/\s]+)\/([^/\s]+?)(?:\.git)?$/;
  private static readonly URL_MAX = 500;
  /** owner/이름 (GitHub의 글자만) */
  static readonly FULL_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
  /** 저장소 목록은 100개씩 이만큼만 (300개) */
  private static readonly PAGES = 3;
  /** 검사 목록은 100개씩 이만큼 (1000개). 더 있으면 다 끝났다고 보지 않는다 */
  private static readonly CHECK_PAGES = 10;
  /** check run의 결과 중 통과로 보는 것 */
  protected static readonly PASSED = ['success', 'neutral', 'skipped'];
  /** 검사를 만들지 못하고 끝난 묶음의 끝 */
  private static readonly UNMADE = ['failure', 'startup_failure', 'timed_out'];

  constructor(
    protected readonly apiUrl: string,
    private readonly token: string,
  ) {
    super();
  }

  /** CI 상태와 미리 보기: 하나라도 떨어지면 failure, 도는 것이 있거나 더 나올 것이 있으면 pending */
  async status(repoUrl: string, sha: string): Promise<ForgeStatus> {
    const { statuses, runs, more } = await this.checksAt(this.repoPath(repoUrl), sha);
    const states = [
      ...(more ? ['pending'] : []),
      ...statuses.map((s) => String(s.state)),
      ...runs.map((r) =>
        r.status !== 'completed'
          ? 'pending'
          : ForgeGateway.PASSED.includes(String(r.conclusion))
            ? 'success'
            : 'failure',
      ),
    ];
    const preview = [
      ...statuses
        .filter((s) => /preview/i.test(String(s.context ?? '')))
        .map((s) => String(s.target_url ?? '')),
      ...runs
        .filter((r) => /preview/i.test(String(r.name ?? '')))
        .map((r) => String(r.details_url ?? '')),
    ].find((u) => /^https?:\/\/\S+$/.test(u) && u.length <= ForgeGateway.URL_MAX);
    const checks: ForgeChecks =
      states.length === 0
        ? 'none'
        : states.some((s) => ['failure', 'error'].includes(s))
          ? 'failure'
          : states.some((s) => s !== 'success')
            ? 'pending'
            : 'success';
    return new ForgeStatus(checks, preview ?? null);
  }

  /**
   * 커밋 하나의 검사 모두. more면 아직 더 나올 수 있다: 앞 작업이 끝나야 검사로 나타나는 작업(needs)이 있어
   * 보이는 검사가 모두 끝났어도 묶음(check suite)이 도는 중이면 끝난 것이 아니다. 묶음을 먼저 읽어야
   * 그 뒤에 읽은 목록이 마지막 목록이다. 검사를 하나도 만들지 않은 앱의 묶음은 늘 queued라 세지 않고,
   * GitHub Actions의 묶음만은 차례를 기다리는 동안(concurrency) 검사가 없어도 센다. Actions가 검사를 하나도 만들지 못하고 끝난
   * 묶음도 본다: 워크플로 파일이 틀렸으면 떨어진 검사 하나로, 사람의 실행 승인을 기다리면 아직 도는 것으로.
   * 묶음에는 어느 워크플로인지가 없어 같은 커밋의 다른 묶음이 통과해도 떨어진 것으로 둔다 (새 커밋이면 풀린다)
   */
  protected async checksAt(
    repo: string,
    ref: string,
  ): Promise<{ runs: Json[]; statuses: Json[]; more: boolean }> {
    const at = `${repo}/commits/${ref}`;
    const suites = await this.pages(`${at}/check-suites`, 'check_suites');
    const [runs, statuses] = await Promise.all([
      this.pages(`${at}/check-runs`, 'check_runs'),
      this.pages(`${at}/status`, 'statuses'),
    ]);
    const actions = (s: Json) => (s.app as Json | undefined)?.slug === 'github-actions';
    const made = (s: Json) => Number(s.latest_check_runs_count) > 0;
    const running = suites.rows.some((s) =>
      s.status === 'completed'
        ? s.conclusion === 'action_required' && actions(s) && !made(s)
        : made(s) || actions(s),
    );
    const unmade = suites.rows
      .filter((s) => s.status === 'completed' && actions(s) && !made(s))
      .filter((s) => ForgeGateway.UNMADE.includes(String(s.conclusion)))
      .map((s) => ({
        ...s,
        name: 'GitHub Actions',
        conclusion: 'startup_failure',
        details_url: '',
      }));
    const more = running || !(suites.whole && runs.whole && statuses.whole);
    return { runs: [...runs.rows, ...unmade], statuses: statuses.rows, more };
  }

  /** 목록을 끝까지 읽는다. whole이 false면 다 읽지 못했다 */
  private async pages(path: string, key: string): Promise<{ rows: Json[]; whole: boolean }> {
    const rows: Json[] = [];
    let total = 0;
    for (let page = 1; page <= ForgeGateway.CHECK_PAGES; page++) {
      const answer = (await this.request('GET', `${path}?per_page=100&page=${page}`)) as Json;
      const found = (answer[key] as Json[] | undefined) ?? [];
      rows.push(...found);
      total = Number(answer.total_count ?? rows.length);
      if (found.length < 100) break;
    }
    return { rows, whole: rows.length >= total };
  }

  /** 승인한 head 그대로이고 여전히 기준 브랜치에 합치는지 보고 squash로 머지한다. 이미 머지됐으면 그대로 끝 */
  async merge(repoUrl: string, number: number, sha: string, base: string): Promise<void> {
    const repo = this.repoPath(repoUrl);
    const pull = (await this.request('GET', `${repo}/pulls/${number}`)) as Json;
    if (pull.merged === true) return;
    if (String((pull.head as Json | undefined)?.sha ?? '') !== sha)
      throw new ForgeRefused(
        '승인한 뒤 PR에 새 커밋이 올라왔어요 (다시 올린 버전을 승인해 주세요)',
      );
    if (pull.state !== 'open') throw new ForgeRefused('닫힌 PR이에요');
    if (String((pull.base as Json | undefined)?.ref ?? '') !== base)
      throw new ForgeRefused(`합칠 브랜치가 ${base}에서 바뀌었어요. GitHub에서 확인해 주세요`);
    // sha를 함께 보내 그 사이 head가 바뀌면 GitHub가 409로 거절한다
    await this.request('PUT', `${repo}/pulls/${number}/merge`, {
      merge_method: 'squash',
      sha,
    });
  }

  /** 토큰으로 볼 수 있는 저장소 (최근 push 순, 100개씩 PAGES쪽까지). 주소가 https가 아닌 줄은 뺀다 */
  async listRepos(): Promise<RemoteRepo[]> {
    const found: RemoteRepo[] = [];
    for (let page = 1; page <= ForgeGateway.PAGES; page++) {
      const rows = (await this.request(
        'GET',
        `/user/repos?sort=pushed&per_page=100&page=${page}`,
      )) as Json[];
      for (const r of Array.isArray(rows) ? rows : []) {
        const url = String(r.html_url ?? '');
        if (!/^https:\/\/\S+$/.test(url) || url.length > ForgeGateway.URL_MAX) continue;
        const pushed = r.pushed_at ? String(r.pushed_at) : null;
        found.push(
          new RemoteRepo(
            String(r.full_name ?? ''),
            url,
            String(r.default_branch ?? 'main'),
            r.private === true,
            pushed,
          ),
        );
      }
      if (!Array.isArray(rows) || rows.length < 100) break;
    }
    return found;
  }

  /** 저장소 하나 (owner/이름). 토큰으로 보이지 않으면 ForgeRefused(404) */
  async repo(fullName: string): Promise<RemoteRepo> {
    if (!ForgeGateway.FULL_NAME.test(fullName))
      throw new ForgeRefused(`저장소 이름은 owner/이름 모양이에요: ${fullName}`);
    return this.remoteOf((await this.request('GET', `/repos/${fullName}`)) as Json);
  }

  /**
   * 토큰 주인의 계정에 새 저장소 (2026-12-07 GitHub 연결을 대화로). README 하나로 시작해 기본 가지가 생긴다.
   * 같은 이름이 이미 있으면(앞 차례에 만들고 적지 못한 것) 그 저장소를 돌려준다: 다시 해도 같다
   */
  async createRepo(name: string, description: string, isPrivate: boolean): Promise<RemoteRepo> {
    try {
      return this.remoteOf(
        (await this.request('POST', '/user/repos', {
          name,
          description,
          private: isPrivate,
          auto_init: true,
        })) as Json,
      );
    } catch (error) {
      if (!(error instanceof ForgeRefused) || !/already exists/i.test(error.message)) throw error;
      const me = (await this.request('GET', '/user')) as Json;
      return this.repo(`${String(me.login ?? '')}/${name}`);
    }
  }

  private remoteOf(r: Json): RemoteRepo {
    const url = String(r.html_url ?? '');
    if (!/^https:\/\/\S+$/.test(url) || url.length > ForgeGateway.URL_MAX)
      throw new ForgeRefused('GitHub가 준 저장소 주소가 https가 아니에요');
    return new RemoteRepo(
      String(r.full_name ?? ''),
      url,
      String(r.default_branch ?? 'main'),
      r.private === true,
      r.pushed_at ? String(r.pushed_at) : null,
    );
  }

  protected repoPath(repoUrl: string): string {
    const found = ForgeGateway.REPO.exec(repoUrl);
    if (!found) throw new ForgeRefused(`저장소 주소가 아니에요: ${repoUrl}`);
    return `/repos/${found[1]}/${found[2]}`;
  }

  /** 부르기 하나의 JSON 답 */
  protected async request(method: string, path: string, body?: object): Promise<unknown> {
    const text = await this.send(method, path, body);
    return text ? JSON.parse(text) : {};
  }

  /**
   * 부르기 하나의 글 답 (accept로 diff 같은 다른 모양도). 4xx는 ForgeRefused(다시 해도 같다),
   * 닿지 못함 · 5xx는 ExternalFailure. 토큰은 머리글에만 싣고 오류 문구에 넣지 않는다
   */
  protected async send(
    method: string,
    path: string,
    body?: object,
    accept = 'application/vnd.github+json',
  ): Promise<string> {
    const answer = await this.call(async (signal) => {
      const res = await fetch(`${this.apiUrl}${path}`, {
        method,
        signal,
        headers: {
          authorization: `Bearer ${this.token}`,
          accept,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'moida',
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      if (res.status >= 500) throw new ExternalFailure(`${this.name} ${res.status}`);
      return { status: res.status, ok: res.ok, text };
    });
    if (!answer.ok) {
      let message = answer.text.slice(0, 200);
      try {
        const json = JSON.parse(answer.text) as Json;
        // 422는 까닭이 errors[].message에 있다 (저장소 만들기의 "name already exists on this account")
        const reasons = (Array.isArray(json.errors) ? json.errors : [])
          .map((e) => String((e as Json).message ?? ''))
          .filter(Boolean);
        message = [String(json.message ?? message), ...reasons].join(' ').slice(0, 300);
      } catch {
        // JSON이 아닌 답
      }
      if (answer.status === 401)
        throw new ForgeRefused(
          `${this.name}이 토큰을 받지 않아요. 설정 › 연결 › MCP의 GitHub 토큰을 확인해 주세요`,
        );
      if (answer.status === 403 && method === 'POST' && path === '/user/repos')
        throw new ForgeRefused(
          'GitHub 토큰에 저장소 만들기 권한이 없어요. 토큰의 Administration을 Read and write로 더해 주세요',
        );
      throw new ForgeRefused(`${this.name} ${method} ${answer.status}: ${message}`);
    }
    return answer.text;
  }
}

/**
 * 공간마다 GitHub 길 (M1, 2026-12-06): 토큰은 패키지 설정이 아니라 MCP 목록의 GitHub 항목에 있고
 * 쓸 때마다 빌린다 (moida.credential('github'), 플러그인 API 0.30). 관리자가 토큰을 바꾸면 다음 차례부터 따른다
 */
export class ForgeSource {
  constructor(
    /** GitHub API 주소 (기본 https://api.github.com, GitHub Enterprise면 https://<호스트>/api/v3) */
    readonly apiUrl: string,
    private readonly github: PluginCredential,
  ) {}

  /** 그 공간의 토큰. MCP 목록에 GitHub 토큰이 없으면 null */
  token(spaceId: string): Promise<string | null> {
    return this.github.token(spaceId);
  }

  /** 그 공간의 GitHub 길. 토큰이 없으면 null */
  async of(spaceId: string): Promise<ForgeGateway | null> {
    const token = await this.github.token(spaceId);
    return token ? new ForgeGateway(this.apiUrl, token) : null;
  }
}
