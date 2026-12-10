// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { TableColumns } from '../../../apps/server/src/plugin-api';

const { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } = TableColumns;
import type { PullCi, PullReviewNext, PullReviewPostState, PullReviewState, PullReviewVerdict, PullStatus, RepoAskKind, RepoAskStatus, TaskAskStatus } from './tables';

const codeGithubSchema = pgSchema('code_github');

/** code_github.pull_reviews */
export const pullReviews = codeGithubSchema.table('pull_reviews', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  pull_id: uuid('pull_id').notNull(),
  task_id: uuid('task_id').notNull(),
  approval_id: uuid('approval_id').notNull(),
  head_sha: text('head_sha').notNull(),
  round: integer('round').notNull(),
  state: text('state').$type<PullReviewState>().notNull(),
  verdict: text('verdict').$type<PullReviewVerdict>(),
  summary: text('summary'),
  findings: jsonb('findings').notNull(),
  resolved: text('resolved').array().notNull(),
  next: text('next').$type<PullReviewNext>(),
  post_state: text('post_state').$type<PullReviewPostState>(),
  post_error: text('post_error'),
  github_review_id: bigint('github_review_id', { mode: 'number' }),
  posted_at: timestamp('posted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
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
  work_item_id: uuid('work_item_id'),
  summary_comment_id: bigint('summary_comment_id', { mode: 'number' }),
  title: text('title').notNull(),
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
  review_post: boolean('review_post').notNull(),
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
