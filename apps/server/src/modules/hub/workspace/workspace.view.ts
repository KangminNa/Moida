import type { WorkspaceRow } from '../hub.tables';

// 작업 공간의 읽기 모양 (O2 2026-12-22, docs/허브.md 5n). 관리자만 본다

/** 앱이 지금 세어 준 것 (repo.state) */
export type RepoState = {
  /** 사본을 만들 수 있는 저장소인가 */
  readonly git: boolean;
  /** 만들 수 없는 까닭: not_a_repo · subfolder · submodules · empty · no_git · not_granted */
  readonly reason: string | null;
  readonly branch: string | null;
  readonly branches: readonly string[];
  /** 커밋하지 않은 파일 수 */
  readonly changed: number;
  /** 시작한 커밋 뒤로 쌓인 커밋 수 */
  readonly ahead: number;
  /** 지금 커밋 (O4c). 옛 앱은 null */
  readonly head: string | null;
};

/** 폴더 하나의 저장소 상태 (새 세션에서 사본 · 원본을 고르기 전에) */
export class RepoView {
  constructor(
    private readonly path: string,
    private readonly repo: RepoState,
  ) {}

  toJSON() {
    const { git, reason, branch, branches, changed } = this.repo;
    return { path: this.path, git, reason, branch, branches: [...branches], changed };
  }
}

/** 사본 하나. live는 그 컴퓨터가 켜져 있을 때만 센 값 */
export class WorkspaceView {
  constructor(
    private readonly r: Readonly<WorkspaceRow>,
    private readonly live: Pick<RepoState, 'changed' | 'ahead'> | null = null,
  ) {}

  toJSON() {
    const r = this.r;
    return {
      id: r.id,
      hubId: r.hub_id,
      chatId: r.chat_id,
      source: r.source,
      path: r.path,
      branch: r.branch,
      from: r.from_ref,
      base: r.base,
      state: r.state,
      /** 만들지 못했거나 지우지 못한 까닭 */
      error: r.error,
      /** 나눈 일의 사본이면 그 일 · 세션의 사본 · 합치기의 자리 · 충돌한 파일 (O4a) */
      taskId: r.task_id,
      parentId: r.parent_id,
      merge: r.merge,
      mergeFiles: [...r.merge_files],
      changed: this.live?.changed ?? null,
      ahead: this.live?.ahead ?? null,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 그 컴퓨터에 남은 사본들 (최근 것부터) */
export class WorkspaceListView {
  constructor(private readonly rows: readonly WorkspaceRow[]) {}

  toJSON() {
    return { workspaces: this.rows.map((r) => new WorkspaceView(r).toJSON()) };
  }
}
