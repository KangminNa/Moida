// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** code_github.merge_plans.status (값 목록 CHECK) */
export const MERGE_PLAN_STATUS = ['waiting', 'merging', 'merged', 'canceled'] as const;
export type MergePlanStatus = (typeof MERGE_PLAN_STATUS)[number];
/** code_github.merge_plans.wait_for (값 목록 CHECK) */
export const MERGE_PLAN_WAIT_FOR = ['checking', 'ci', 'ci_failed', 'opinions', 'fixing'] as const;
export type MergePlanWaitFor = (typeof MERGE_PLAN_WAIT_FOR)[number];
/** code_github.merge_plans.reason (값 목록 CHECK) */
export const MERGE_PLAN_REASON = ['person', 'other_commit', 'held', 'stopped', 'conflict', 'closed', 'refused', 'unreadable', 'expired', 'other_base'] as const;
export type MergePlanReason = (typeof MERGE_PLAN_REASON)[number];
/** code_github.merge_plans */
export interface MergePlanRow {
  id: string;
  space_id: string;
  pull_id: string;
  planned_by: string;
  planned_sha: string;
  head_sha: string;
  head_at: Date;
  status: MergePlanStatus;
  wait_for: MergePlanWaitFor;
  wait_count: number;
  reason: MergePlanReason | null;
  created_at: Date;
  updated_at: Date;
}
export type MergePlanNew = Partial<MergePlanRow> & Pick<MergePlanRow, 'id' | 'space_id' | 'pull_id' | 'planned_by' | 'planned_sha' | 'head_sha'>;

/** code_github.pull_repairs.status (값 목록 CHECK) */
export const PULL_REPAIR_STATUS = ['asked', 'fixing', 'pushing', 'held', 'pushed', 'answered', 'stopped'] as const;
export type PullRepairStatus = (typeof PULL_REPAIR_STATUS)[number];
/** code_github.pull_repairs.kind (값 목록 CHECK) */
export const PULL_REPAIR_KIND = ['ci', 'review'] as const;
export type PullRepairKind = (typeof PULL_REPAIR_KIND)[number];
/** code_github.pull_repairs */
export interface PullRepairRow {
  id: string;
  space_id: string;
  pull_id: string;
  attempt: number;
  head_sha: string;
  checks: unknown;
  fingerprint: string;
  status: PullRepairStatus;
  pushed_sha: string | null;
  created_at: Date;
  updated_at: Date;
  kind: PullRepairKind;
  task_id: string | null;
  reason: string | null;
}
export type PullRepairNew = Partial<PullRepairRow> & Pick<PullRepairRow, 'id' | 'space_id' | 'pull_id' | 'attempt' | 'head_sha' | 'checks'>;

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
  task_id: string | null;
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
  spec: string;
  title: string;
  chat_id: string | null;
  followed_at: Date | null;
  follow_stop: string | null;
  follow_passed: string | null;
  review_followed_at: Date | null;
  review_stop: string | null;
  review_read_at: Date | null;
  head_at: Date;
}
export type PullNew = Partial<PullRow> & Pick<PullRow, 'id' | 'space_id' | 'repo_id' | 'branch' | 'number' | 'url' | 'head_sha'>;

/** code_github.repo_asks.kind (값 목록 CHECK) */
export const REPO_ASK_KIND = ['create', 'link'] as const;
export type RepoAskKind = (typeof REPO_ASK_KIND)[number];
/** code_github.repo_asks.status (값 목록 CHECK) */
export const REPO_ASK_STATUS = ['asked', 'started', 'done', 'failed', 'dropped'] as const;
export type RepoAskStatus = (typeof REPO_ASK_STATUS)[number];
/** code_github.repo_asks */
export interface RepoAskRow {
  id: string;
  space_id: string;
  asked_by: string;
  request_id: string;
  kind: RepoAskKind;
  project_id: string;
  name: string;
  description: string;
  private: boolean;
  repo_id: string | null;
  status: RepoAskStatus;
  approval_id: string | null;
  claimed_at: Date | null;
  error: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}
export type RepoAskNew = Partial<RepoAskRow> & Pick<RepoAskRow, 'id' | 'space_id' | 'asked_by' | 'request_id' | 'kind' | 'project_id' | 'name'>;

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

/** code_github.review_items.kind (값 목록 CHECK) */
export const REVIEW_ITEM_KIND = ['line', 'review', 'talk'] as const;
export type ReviewItemKind = (typeof REVIEW_ITEM_KIND)[number];
/** code_github.review_items.status (값 목록 CHECK) */
export const REVIEW_ITEM_STATUS = ['listed', 'waiting', 'asked', 'answered', 'resolved'] as const;
export type ReviewItemStatus = (typeof REVIEW_ITEM_STATUS)[number];
/** code_github.review_items.result (값 목록 CHECK) */
export const REVIEW_ITEM_RESULT = ['fixed', 'declined', 'question'] as const;
export type ReviewItemResult = (typeof REVIEW_ITEM_RESULT)[number];
/** code_github.review_items.reply_status (값 목록 CHECK) */
export const REVIEW_ITEM_REPLY_STATUS = ['asked', 'sent', 'failed'] as const;
export type ReviewItemReplyStatus = (typeof REVIEW_ITEM_REPLY_STATUS)[number];
/** code_github.review_items */
export interface ReviewItemRow {
  id: string;
  space_id: string;
  pull_id: string;
  thread_id: string;
  kind: ReviewItemKind;
  path: string;
  line: number | null;
  url: string;
  comments: unknown;
  last_id: string;
  said_at: Date;
  status: ReviewItemStatus;
  quiet_until: Date | null;
  repair_id: string | null;
  result: ReviewItemResult | null;
  reply: string;
  reply_status: ReviewItemReplyStatus | null;
  reply_asked_at: Date | null;
  reply_error: string | null;
  posted_id: string | null;
  created_at: Date;
  updated_at: Date;
}
export type ReviewItemNew = Partial<ReviewItemRow> & Pick<ReviewItemRow, 'id' | 'space_id' | 'pull_id' | 'thread_id' | 'kind' | 'comments' | 'last_id' | 'said_at' | 'status'>;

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
  continue_pull_id: string | null;
}
export type TaskAskNew = Partial<TaskAskRow> & Pick<TaskAskRow, 'id' | 'space_id' | 'repo_id' | 'request_id' | 'paths' | 'instruction' | 'asked_by'>;
