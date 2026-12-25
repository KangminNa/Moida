// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { TableColumns } from '../../../apps/server/src/plugin-api';

const { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } = TableColumns;
import type { MergePlanReason, MergePlanStatus, MergePlanWaitFor, PullCi, PullRepairKind, PullRepairStatus, PullStatus, RepoAskKind, RepoAskStatus, ReviewItemKind, ReviewItemReplyStatus, ReviewItemResult, ReviewItemStatus, TaskAskStatus } from './tables';

const codeGithubSchema = pgSchema('code_github');

/** code_github.merge_plans */
export const mergePlans = codeGithubSchema.table('merge_plans', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  pull_id: uuid('pull_id').notNull(),
  planned_by: uuid('planned_by').notNull(),
  planned_sha: text('planned_sha').notNull(),
  head_sha: text('head_sha').notNull(),
  head_at: timestamp('head_at', { withTimezone: true }).notNull(),
  status: text('status').$type<MergePlanStatus>().notNull(),
  wait_for: text('wait_for').$type<MergePlanWaitFor>().notNull(),
  wait_count: integer('wait_count').notNull(),
  reason: text('reason').$type<MergePlanReason>(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** code_github.pull_repairs */
export const pullRepairs = codeGithubSchema.table('pull_repairs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  pull_id: uuid('pull_id').notNull(),
  attempt: integer('attempt').notNull(),
  head_sha: text('head_sha').notNull(),
  checks: jsonb('checks').notNull(),
  fingerprint: text('fingerprint').notNull(),
  status: text('status').$type<PullRepairStatus>().notNull(),
  pushed_sha: text('pushed_sha'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  kind: text('kind').$type<PullRepairKind>().notNull(),
  task_id: uuid('task_id'),
  reason: text('reason'),
});

/** code_github.pulls */
export const pulls = codeGithubSchema.table('pulls', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  repo_id: uuid('repo_id').notNull(),
  task_id: uuid('task_id'),
  branch: text('branch').notNull(),
  number: integer('number').notNull(),
  url: text('url').notNull(),
  head_sha: text('head_sha').notNull(),
  checks: jsonb('checks').notNull(),
  status: text('status').$type<PullStatus>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  merge_approval_id: uuid('merge_approval_id'),
  merge_asked_at: timestamp('merge_asked_at', { withTimezone: true }),
  merge_error: text('merge_error'),
  ci: text('ci').$type<PullCi>(),
  preview_url: text('preview_url'),
  ci_checked_at: timestamp('ci_checked_at', { withTimezone: true }),
  spec: text('spec').notNull(),
  title: text('title').notNull(),
  chat_id: uuid('chat_id'),
  followed_at: timestamp('followed_at', { withTimezone: true }),
  follow_stop: text('follow_stop'),
  follow_passed: text('follow_passed'),
  review_followed_at: timestamp('review_followed_at', { withTimezone: true }),
  review_stop: text('review_stop'),
  review_read_at: timestamp('review_read_at', { withTimezone: true }),
  head_at: timestamp('head_at', { withTimezone: true }).notNull(),
});

/** code_github.repo_asks */
export const repoAsks = codeGithubSchema.table('repo_asks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  asked_by: uuid('asked_by').notNull(),
  request_id: text('request_id').notNull(),
  kind: text('kind').$type<RepoAskKind>().notNull(),
  project_id: uuid('project_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  private: boolean('private').notNull(),
  repo_id: uuid('repo_id'),
  status: text('status').$type<RepoAskStatus>().notNull(),
  approval_id: uuid('approval_id'),
  claimed_at: timestamp('claimed_at', { withTimezone: true }),
  error: text('error'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** code_github.repos */
export const repos = codeGithubSchema.table('repos', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  base: text('base').notNull(),
  setup: text('setup').notNull(),
  checks: text('checks').array().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  archived_at: timestamp('archived_at', { withTimezone: true }),
});

/** code_github.review_items */
export const reviewItems = codeGithubSchema.table('review_items', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  pull_id: uuid('pull_id').notNull(),
  thread_id: text('thread_id').notNull(),
  kind: text('kind').$type<ReviewItemKind>().notNull(),
  path: text('path').notNull(),
  line: integer('line'),
  url: text('url').notNull(),
  comments: jsonb('comments').notNull(),
  last_id: text('last_id').notNull(),
  said_at: timestamp('said_at', { withTimezone: true }).notNull(),
  status: text('status').$type<ReviewItemStatus>().notNull(),
  quiet_until: timestamp('quiet_until', { withTimezone: true }),
  repair_id: uuid('repair_id'),
  result: text('result').$type<ReviewItemResult>(),
  reply: text('reply').notNull(),
  reply_status: text('reply_status').$type<ReviewItemReplyStatus>(),
  reply_asked_at: timestamp('reply_asked_at', { withTimezone: true }),
  reply_error: text('reply_error'),
  posted_id: text('posted_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** code_github.task_asks */
export const taskAsks = codeGithubSchema.table('task_asks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  repo_id: uuid('repo_id').notNull(),
  request_id: text('request_id').notNull(),
  paths: text('paths').array().notNull(),
  instruction: text('instruction').notNull(),
  agent_id: uuid('agent_id'),
  asked_by: uuid('asked_by').notNull(),
  status: text('status').$type<TaskAskStatus>().notNull(),
  approval_id: uuid('approval_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  continue_pull_id: uuid('continue_pull_id'),
});
