import type { RepoAskRow } from './tables';

// GitHub 연결을 대화로 (2026-12-07, docs/코드작업.md 9h)의 답. MCP는 snake_case, 콘솔(승인 카드)은 camelCase

/** github_repos의 한 줄: 토큰으로 보이는 GitHub 저장소와 등록한 id */
export class GithubRepoView {
  constructor(
    private readonly fullName: string,
    private readonly url: string,
    private readonly isPrivate: boolean,
    private readonly defaultBranch: string,
    private readonly repoId: string | null,
  ) {}

  toJSON() {
    return {
      full_name: this.fullName,
      url: this.url,
      private: this.isPrivate,
      default_branch: this.defaultBranch,
      registered: this.repoId !== null,
      repo_id: this.repoId,
    };
  }
}

/** github_repos (MCP) */
export class GithubRepoListView {
  constructor(
    private readonly repos: readonly GithubRepoView[],
    private readonly more: boolean,
  ) {}

  toJSON() {
    return { repos: this.repos.map((r) => r.toJSON()), more: this.more };
  }
}

/**
 * repo_link (MCP): linked · same면 그 프로젝트의 저장소가 이것이다. needs_approval이면 다른 저장소가 이어져 있어
 * 요청 한 줄(ask_id · version)을 남겼다: code_repo_link로 관리자 승인을 올린다
 */
export class RepoLinkedView {
  constructor(
    private readonly repoId: string,
    private readonly projectId: string,
    private readonly created: boolean,
    private readonly status: 'linked' | 'same' | 'needs_approval',
    private readonly ask: Readonly<RepoAskRow> | null,
  ) {}

  toJSON() {
    return {
      repo_id: this.repoId,
      project_id: this.projectId,
      created: this.created,
      status: this.status,
      ...(this.ask
        ? { ask_id: this.ask.id, version: this.ask.version, next: 'code_repo_link' }
        : {}),
    };
  }
}

/** repo_create (MCP): 만들기 요청 한 줄. next의 능력 도구로 승인을 올린다 (비공개는 Moda가 승인) */
export class RepoAskedView {
  constructor(private readonly row: Readonly<RepoAskRow>) {}

  toJSON() {
    const r = this.row;
    return {
      ask_id: r.id,
      version: r.version,
      name: r.name,
      private: r.private,
      status: r.status,
      next: r.private ? 'code_repo_create' : 'code_repo_create_public',
    };
  }
}

/** GET /repo-asks/:id: 승인 카드가 보이는 저장소 요청 (콘솔) */
export class RepoAskView {
  constructor(
    private readonly row: Readonly<RepoAskRow>,
    /** 잇기 요청이면 이을 저장소의 주소 */
    private readonly repoUrl: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      description: r.description,
      private: r.private,
      status: r.status,
      error: r.error,
      projectId: r.project_id,
      repoUrl: this.repoUrl,
      version: r.version,
    };
  }
}

/** 만들 차례가 된 요청 (반복 작업에게) */
export class RepoCreatesView {
  constructor(private readonly rows: readonly Readonly<RepoAskRow>[]) {}

  toJSON() {
    return {
      asks: this.rows.map((r) => ({
        id: r.id,
        spaceId: r.space_id,
        name: r.name,
        description: r.description,
        private: r.private,
      })),
    };
  }
}
