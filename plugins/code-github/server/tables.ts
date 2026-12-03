// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** code_github.pulls.status (값 목록 CHECK) */
export const PULL_STATUS = ['open', 'merging', 'merged', 'closed'] as const;
export type PullStatus = (typeof PULL_STATUS)[number];
/** code_github.pulls.ci (값 목록 CHECK) */
export const PULL_CI = ['success', 'pending', 'failure', 'none'] as const;
export type PullCi = (typeof PULL_CI)[number];
/** code_github.pulls */
export interface PullRow {
  id: string;
  space_id: string;
  repo_id: string;
  task_id: string;
  branch: string;
  number: number;
  url: string;
  head_sha: string;
  checks: unknown;
  status: PullStatus;
  version: number;
  created_at: Date;
  updated_at: Date;
  merge_approval_id: string | null;
  merge_asked_at: Date | null;
  merge_error: string | null;
  ci: PullCi | null;
  preview_url: string | null;
  ci_checked_at: Date | null;
}
export type PullNew = Partial<PullRow> & Pick<PullRow, 'id' | 'space_id' | 'repo_id' | 'task_id' | 'branch' | 'number' | 'url' | 'head_sha'>;

/** code_github.repos */
export interface RepoRow {
  id: string;
  space_id: string;
  name: string;
  url: string;
  base: string;
  setup: string;
  checks: readonly string[];
  version: number;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
}
export type RepoNew = Partial<RepoRow> & Pick<RepoRow, 'id' | 'space_id' | 'name' | 'url' | 'base'>;

/** code_github.task_asks.status (값 목록 CHECK) */
export const TASK_ASK_STATUS = ['asked', 'started', 'dropped'] as const;
export type TaskAskStatus = (typeof TASK_ASK_STATUS)[number];
/** code_github.task_asks */
export interface TaskAskRow {
  id: string;
  space_id: string;
  repo_id: string;
  request_id: string;
  paths: readonly string[];
  instruction: string;
  agent_id: string | null;
  asked_by: string;
  status: TaskAskStatus;
  approval_id: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}
export type TaskAskNew = Partial<TaskAskRow> & Pick<TaskAskRow, 'id' | 'space_id' | 'repo_id' | 'request_id' | 'paths' | 'instruction' | 'asked_by'>;
