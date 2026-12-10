import type { PullReviewRow, PullRow, RepoRow, TaskAskRow } from './tables';

// 이 패키지가 내보내는 모양. 보는 사람마다 나눈다: 콘솔(주인)은 camelCase, 러너(MCP)는 snake_case.

/** 등록한 저장소 하나 (콘솔) */
export class RepoView {
  constructor(private readonly row: Readonly<RepoRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: r.name,
      url: r.url,
      base: r.base,
      setup: r.setup,
      checks: r.checks,
      /** 판정을 GitHub PR에 COMMENT로 옮기는가 (K3b-2, 관리자가 켠다) */
      reviewPost: r.review_post,
      archivedAt: r.archived_at?.toISOString() ?? null,
      version: r.version,
    };
  }
}

/** 저장소 목록 (콘솔) */
export class RepoListView {
  constructor(private readonly repos: readonly RepoView[]) {}

  toJSON() {
    return { repos: this.repos.map((r) => r.toJSON()) };
  }
}

/** 러너가 연 PR 하나 (콘솔, 결재 화면). 저장소 이름까지 */
export class PullView {
  constructor(
    private readonly row: Readonly<PullRow>,
    private readonly repoName: string,
    /** 이 PR의 마지막 검토 (K3b-2, 승인 카드). 목록에는 싣지 않는다 */
    private readonly review: ReviewView | null = null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      repoId: r.repo_id,
      repoName: this.repoName,
      taskId: r.task_id,
      number: r.number,
      url: r.url,
      branch: r.branch,
      /** 바깥 PR의 제목 (code_pr_take, 2026-12-10). Moida가 연 PR은 빈 글 */
      title: r.title,
      headSha: r.head_sha,
      checks: r.checks as { command: string; ok: boolean }[],
      status: r.status,
      version: r.version,
      /** 저장소 CI의 상태 (반복 작업이 읽은 것, 아직 못 봤으면 null) · CI가 남긴 미리 보기 주소 (Moida 2 S2) */
      ci: r.ci,
      previewUrl: r.preview_url,
      ciCheckedAt: r.ci_checked_at?.toISOString() ?? null,
      mergeError: r.merge_error,
      updatedAt: r.updated_at.toISOString(),
      review: this.review?.toJSON() ?? null,
    };
  }
}

/** PR 목록 (콘솔) */
export class PullListView {
  constructor(private readonly pulls: readonly PullView[]) {}

  toJSON() {
    return { pulls: this.pulls.map((p) => p.toJSON()) };
  }
}

/** 일을 맡긴 뒤 (콘솔). 작업은 코어가 이벤트를 받아 만든다 */
export class AskedView {
  constructor(private readonly requestId: string) {}

  toJSON() {
    return { requestId: this.requestId };
  }
}

/** code_credential의 답 (러너에게만). 토큰은 러너의 메모리에만 둔다 */
export class CredentialView {
  constructor(
    private readonly token: string,
    private readonly apiUrl: string,
    /** "고쳐 달라"로 다시 온 일이면 이미 연 PR */
    private readonly pull: Readonly<PullRow> | null,
  ) {}

  toJSON() {
    return {
      token: this.token,
      api_url: this.apiUrl,
      /** 저장소 서비스는 GitHub 하나 (검색 S8 (f)). 이 칸을 읽는 옛 러너를 위해 남긴다 */
      forge: 'github',
      pull: this.pull ? { number: this.pull.number, branch: this.pull.branch } : null,
    };
  }
}

/** code_pull_opened의 답 (러너에게). 이 판으로 결재를 올린다 */
export class PullOpenedView {
  constructor(private readonly row: Readonly<PullRow>) {}

  toJSON() {
    return { pull_id: this.row.id, version: this.row.version };
  }
}

/** 결재 이벤트를 받은 뒤 (코어가 버린다) */
export class ConfirmedView {
  constructor(private readonly handled: boolean) {}

  toJSON() {
    return { handled: this.handled };
  }
}

/** 머지를 기다리는 PR (반복 작업에게) */
export class MergeQueueView {
  constructor(
    private readonly rows: readonly {
      id: string;
      number: number;
      head_sha: string;
      merge_asked_at: Date;
      url: string;
      space_id: string;
    }[],
  ) {}

  toJSON() {
    return {
      pulls: this.rows.map((r) => ({
        id: r.id,
        number: r.number,
        headSha: r.head_sha,
        askedAt: r.merge_asked_at.toISOString(),
        url: r.url,
        spaceId: r.space_id,
      })),
    };
  }
}

/** 머지 결과를 적었는가 */
export class MergeReportedView {
  constructor(private readonly done: boolean) {}

  toJSON() {
    return { done: this.done };
  }
}

/** 반복 작업 CiJob이 CI 상태를 읽을 열린 PR */
export class CiQueueView {
  constructor(
    private readonly rows: readonly {
      id: string;
      head_sha: string;
      url: string;
      space_id: string;
    }[],
  ) {}

  toJSON() {
    return {
      pulls: this.rows.map((r) => ({
        id: r.id,
        headSha: r.head_sha,
        url: r.url,
        spaceId: r.space_id,
      })),
    };
  }
}

/** code_repos의 답 (MCP라 snake_case): 코드 작업을 요청할 수 있는 저장소. 명령(setup · checks)은 싣지 않는다 */
export class AgentRepoListView {
  constructor(private readonly rows: readonly RepoRow[]) {}

  toJSON() {
    return {
      repos: this.rows.map((r) => ({
        id: r.id,
        name: r.name,
        url: r.url,
        base: r.base,
      })),
    };
  }
}

/** code_ask_task의 답 (MCP): 이 ask_id · version으로 code_task_start를 부른다 (플러그인 API 0.24 능력 code.task.start) */
export class TaskAskedView {
  constructor(private readonly row: Readonly<TaskAskRow>) {}

  toJSON() {
    return { ask_id: this.row.id, version: this.row.version, status: this.row.status };
  }
}

/** 코드 작업 요청 하나 (콘솔: 승인 화면 · 결과 카드가 저장소 · 경로 · 지시를 보인다) */
export class TaskAskView {
  constructor(
    private readonly row: Readonly<TaskAskRow>,
    private readonly repo: Readonly<RepoRow>,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      repo: { id: this.repo.id, name: this.repo.name, url: this.repo.url, base: this.repo.base },
      paths: r.paths,
      instruction: r.instruction,
      agentId: r.agent_id,
      askedBy: r.asked_by,
      status: r.status,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** GitHub 저장소 하나 (콘솔, K3a). 이미 등록했으면 repoId */
export class RemoteRepoView {
  constructor(
    private readonly fullName: string,
    private readonly url: string,
    private readonly defaultBranch: string,
    private readonly isPrivate: boolean,
    private readonly pushedAt: string | null,
    private readonly repoId: string | null,
  ) {}

  toJSON() {
    return {
      fullName: this.fullName,
      url: this.url,
      defaultBranch: this.defaultBranch,
      private: this.isPrivate,
      pushedAt: this.pushedAt,
      repoId: this.repoId,
    };
  }
}

/** 새 프로젝트에서 고를 GitHub 저장소 목록 (콘솔) */
export class RemoteRepoListView {
  constructor(private readonly repos: readonly RemoteRepoView[]) {}

  toJSON() {
    return { repos: this.repos.map((r) => r.toJSON()) };
  }
}

/** 검토를 열었나 (이벤트 처리의 답). 머지 결재가 아니거나 열 PR이 없으면 null */
export class ReviewOpenedView {
  constructor(private readonly reviewId: string | null) {}

  toJSON() {
    return { reviewId: this.reviewId };
  }
}

/** PR 검토 하나 (K3b-2): 승인 카드 · code_pr_verdict의 답 */
export class ReviewView {
  constructor(private readonly row: Readonly<PullReviewRow>) {}

  toJSON() {
    const r = this.row;
    return {
      reviewId: r.id,
      round: r.round,
      headSha: r.head_sha,
      state: r.state,
      verdict: r.verdict,
      summary: r.summary,
      findings: r.findings as {
        path: string;
        line: number | null;
        start_line: number | null;
        side: string;
        severity: 'must' | 'should' | 'nit';
        body: string;
      }[],
      resolved: r.resolved,
      /** redo: 원래 코드 일에 돌려보냄 · approval: 사람의 승인 카드로 */
      next: r.next,
      /** GitHub로 옮긴 상태 (저장소에 켰을 때만, 아니면 null) */
      postState: r.post_state,
      postError: r.post_error,
      decidedAt: r.decided_at?.toISOString() ?? null,
    };
  }
}

/** code_pr_verdict의 답: { review_id, next: redo · approval · stale } */
export class VerdictView {
  constructor(private readonly row: Readonly<PullReviewRow>) {}

  toJSON() {
    const r = this.row;
    return {
      review_id: r.id,
      state: r.state,
      verdict: r.verdict,
      next: r.state === 'stale' ? 'stale' : r.next,
    };
  }
}

/** code_pr_read의 답: 읽은 method와 그 내용 */
export class PrReadView {
  constructor(
    private readonly method: string,
    private readonly data: Readonly<Record<string, unknown>>,
  ) {}

  toJSON() {
    return { method: this.method, ...this.data };
  }
}

/** PR의 바뀐 코드 (콘솔, 2026-12-07): 파일마다 더한 · 지운 줄 수와 통째 diff */
export class PullDiffView {
  constructor(
    private readonly pull: Pick<PullRow, 'id' | 'url' | 'number' | 'status' | 'head_sha'>,
    private readonly files: readonly Record<string, unknown>[],
    private readonly diff: string,
    private readonly truncated: boolean,
  ) {}

  toJSON() {
    const p = this.pull;
    return {
      pull: { id: p.id, url: p.url, number: p.number, status: p.status, headSha: p.head_sha },
      files: this.files.map((f) => ({
        path: String(f.path ?? ''),
        status: String(f.status ?? ''),
        additions: Number(f.additions ?? 0),
        deletions: Number(f.deletions ?? 0),
      })),
      diff: this.diff,
      truncated: this.truncated,
    };
  }
}

/** 반복 작업이 GitHub로 옮길 검토 (서버 자신만) */
export class PostQueueView {
  constructor(private readonly reviews: readonly object[]) {}

  toJSON() {
    return { reviews: this.reviews };
  }
}

/** code_analyze의 답 (에이전트에게, G4): 연 읽기 일의 요청 id. 이 일은 분석이 끝날 때까지 기다리고, 끝나면 결과를 받는다 */
export class AnalyzeOpenedView {
  constructor(private readonly requestId: string) {}

  toJSON() {
    return {
      opened: true,
      request_id: this.requestId,
      note: '읽기만 하는 코드 작업을 이 일 아래에 열었어요 (승인 · PR 없음). 이 일은 곧 분석을 기다리는 상태가 되고, 끝나면 깨어나 분석 결과를 받아요. 지금 답을 내거나 끝내지 말고 다른 맡길 일이 없으면 여기서 멈추세요',
    };
  }
}
