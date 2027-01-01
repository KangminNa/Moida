// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { AppFeatureOs, AppFeatureRevisionBy, AppNoteOs, AppNoteQueueKind, AppNoteQueueOs, AppNoteQueueState, AppNoteRevisionBy, CheckState, CommandCreatedBy, CommandFeedbackKind, CommandFeedbackState, CommandHand, CommandRevisionBy, CommandSystem, GrantHand, GrantMode, HubHand, HubOs, PageShotSide, PushState, ReplyWatchState, ScriptEventKind, ScriptOrigin, ScriptStatus, ShareHand, ShareMode, ShareRequestHand, ShareRequestMode, ShareRequestStatus, ShareRequestTerm, SiteFlowState, TransferDirection, WorkspaceMerge, WorkspaceState } from './hub.tables';

const hubSchema = pgSchema('hub');

/** hub.app_feature_revisions */
export const appFeatureRevisions = hubSchema.table('app_feature_revisions', {
  feature_id: uuid('feature_id').notNull(),
  revision: integer('revision').notNull(),
  use_when: text('use_when').notNull(),
  steps: text('steps').array().notNull(),
  done_when: text('done_when').notNull(),
  by: text('by').$type<AppFeatureRevisionBy>().notNull(),
  note: text('note').notNull(),
  from_script_id: uuid('from_script_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** hub.app_features */
export const appFeatures = hubSchema.table('app_features', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  os: text('os').$type<AppFeatureOs>().notNull(),
  app: text('app').notNull(),
  site: text('site').notNull(),
  name: text('name').notNull(),
  revision: integer('revision').notNull(),
  disabled: boolean('disabled').notNull(),
  pinned: boolean('pinned').notNull(),
  uses: integer('uses').notNull(),
  fails: integer('fails').notNull(),
  recent: text('recent').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.app_note_queue */
export const appNoteQueue = hubSchema.table('app_note_queue', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  script_id: uuid('script_id').notNull(),
  os: text('os').$type<AppNoteQueueOs>().notNull(),
  app: text('app').notNull(),
  site: text('site').notNull(),
  kind: text('kind').$type<AppNoteQueueKind>().notNull(),
  note_revision: integer('note_revision'),
  turns: integer('turns').notNull(),
  ms: integer('ms').notNull(),
  trail: jsonb('trail').notNull(),
  state: text('state').$type<AppNoteQueueState>().notNull(),
  taken_at: timestamp('taken_at', { withTimezone: true }),
  result_revision: integer('result_revision'),
  result_note: text('result_note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  settled_at: timestamp('settled_at', { withTimezone: true }),
  version: integer('version').notNull(),
  feature: text('feature').notNull(),
  feature_revision: integer('feature_revision'),
});

/** hub.app_note_revisions */
export const appNoteRevisions = hubSchema.table('app_note_revisions', {
  note_id: uuid('note_id').notNull(),
  revision: integer('revision').notNull(),
  lines: text('lines').array().notNull(),
  by: text('by').$type<AppNoteRevisionBy>().notNull(),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** hub.app_notes */
export const appNotes = hubSchema.table('app_notes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  os: text('os').$type<AppNoteOs>().notNull(),
  app: text('app').notNull(),
  site: text('site').notNull(),
  revision: integer('revision').notNull(),
  disabled: boolean('disabled').notNull(),
  pinned: boolean('pinned').notNull(),
  uses: integer('uses').notNull(),
  fails: integer('fails').notNull(),
  recent: text('recent').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.check_commands */
export const checkCommands = hubSchema.table('check_commands', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  source: text('source').notNull(),
  prepare: text('prepare').notNull(),
  test: text('test').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.checks */
export const checks = hubSchema.table('checks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  workspace_id: uuid('workspace_id').notNull(),
  batch_id: uuid('batch_id').notNull(),
  baseline: boolean('baseline').notNull(),
  prepare: text('prepare').notNull(),
  test: text('test').notNull(),
  state: text('state').$type<CheckState>().notNull(),
  commit: text('commit'),
  exit_code: integer('exit_code'),
  ms: integer('ms'),
  tail: text('tail').notNull(),
  test_files: integer('test_files').notNull(),
  error: text('error'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.command_feedback */
export const commandFeedback = hubSchema.table('command_feedback', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  script_id: uuid('script_id').notNull(),
  kind: text('kind').$type<CommandFeedbackKind>().notNull(),
  command_id: uuid('command_id'),
  command_revision: integer('command_revision'),
  state: text('state').$type<CommandFeedbackState>().notNull(),
  taken_at: timestamp('taken_at', { withTimezone: true }),
  result_command_id: uuid('result_command_id'),
  result_revision: integer('result_revision'),
  result_note: text('result_note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  settled_at: timestamp('settled_at', { withTimezone: true }),
  version: integer('version').notNull(),
});

/** hub.command_revisions */
export const commandRevisions = hubSchema.table('command_revisions', {
  command_id: uuid('command_id').notNull(),
  revision: integer('revision').notNull(),
  template: jsonb('template').notNull(),
  from_script_id: uuid('from_script_id'),
  by: text('by').$type<CommandRevisionBy>().notNull(),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** hub.commands */
export const commands = hubSchema.table('commands', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  summary: text('summary').notNull(),
  params: jsonb('params').notNull(),
  hands: text('hands').array().$type<CommandHand[]>().notNull(),
  systems: text('systems').array().$type<CommandSystem[]>().notNull(),
  revision: integer('revision').notNull(),
  disabled: boolean('disabled').notNull(),
  pinned: boolean('pinned').notNull(),
  created_by: text('created_by').$type<CommandCreatedBy>().notNull(),
  uses: integer('uses').notNull(),
  fails: integer('fails').notNull(),
  recent: text('recent').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.grants */
export const grants = hubSchema.table('grants', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  hand: text('hand').$type<GrantHand>().notNull(),
  target: text('target').notNull(),
  mode: text('mode').$type<GrantMode>().notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  local_off_at: timestamp('local_off_at', { withTimezone: true }),
  version: integer('version').notNull(),
  confirmed_at: timestamp('confirmed_at', { withTimezone: true }),
});

/** hub.hubs */
export const hubs = hubSchema.table('hubs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  device_id: uuid('device_id').notNull(),
  name: text('name').notNull(),
  os: text('os').$type<HubOs>().notNull(),
  arch: text('arch').notNull(),
  app_version: text('app_version').notNull(),
  hands: text('hands').array().$type<HubHand[]>().notNull(),
  l2_ready: boolean('l2_ready').notNull(),
  l2_model: text('l2_model'),
  last_seen_at: timestamp('last_seen_at', { withTimezone: true }),
  paused: boolean('paused').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  procs: jsonb('procs').notNull(),
  owner_id: uuid('owner_id'),
  parts: boolean('parts'),
  confirms: boolean('confirms'),
});

/** hub.page_shots */
export const pageShots = hubSchema.table('page_shots', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  script_id: uuid('script_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  side: text('side').$type<PageShotSide>().notNull(),
  path: text('path').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  wide: integer('wide').notNull(),
  status: integer('status'),
  errors: integer('errors').notNull(),
  blocked: integer('blocked').notNull(),
  more: boolean('more').notNull(),
  note: text('note'),
  mime: text('mime').notNull(),
  blob_hash: text('blob_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
  rival_id: uuid('rival_id'),
});

/** hub.pushes */
export const pushes = hubSchema.table('pushes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  request_id: text('request_id').notNull(),
  dir: text('dir').notNull(),
  repo: text('repo').notNull(),
  branch: text('branch').notNull(),
  from_sha: text('from_sha').notNull(),
  state: text('state').$type<PushState>().notNull(),
  head: text('head'),
  reason: text('reason'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
  start_sha: text('start_sha'),
  to_sha: text('to_sha'),
});

/** hub.reply_watches */
export const replyWatches = hubSchema.table('reply_watches', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  task_id: uuid('task_id').notNull(),
  app: text('app').notNull(),
  partner: text('partner').notNull(),
  state: text('state').$type<ReplyWatchState>().notNull(),
  reason: text('reason'),
  turn: integer('turn').notNull(),
  replies: integer('replies').notNull(),
  replies_max: integer('replies_max').notNull(),
  until: timestamp('until', { withTimezone: true }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.script_events */
export const scriptEvents = hubSchema.table('script_events', {
  script_id: uuid('script_id').notNull(),
  seq: integer('seq').notNull(),
  kind: text('kind').$type<ScriptEventKind>().notNull(),
  data: jsonb('data').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
});

/** hub.scripts */
export const scripts = hubSchema.table('scripts', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  task_id: uuid('task_id'),
  request_id: text('request_id').notNull(),
  goal: text('goal').notNull(),
  script: jsonb('script').notNull(),
  dry_run: boolean('dry_run').notNull(),
  status: text('status').$type<ScriptStatus>().notNull(),
  result_summary: text('result_summary'),
  escalation: jsonb('escalation'),
  l2_turns: integer('l2_turns').notNull(),
  l2_ms: integer('l2_ms').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  started_at: timestamp('started_at', { withTimezone: true }),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  version: integer('version').notNull(),
  waiting: jsonb('waiting'),
  command_name: text('command_name'),
  command_revision: integer('command_revision'),
  origin: text('origin').$type<ScriptOrigin>().notNull(),
  guest: boolean('guest').notNull(),
  asked_by: uuid('asked_by'),
});

/** hub.share_requests */
export const shareRequests = hubSchema.table('share_requests', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  person_id: uuid('person_id'),
  chat_id: uuid('chat_id'),
  hand: text('hand').$type<ShareRequestHand>().notNull(),
  target: text('target').notNull(),
  mode: text('mode').$type<ShareRequestMode>().notNull(),
  term: text('term').$type<ShareRequestTerm>().notNull(),
  reason: text('reason').notNull(),
  status: text('status').$type<ShareRequestStatus>().notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  answered_at: timestamp('answered_at', { withTimezone: true }),
  version: integer('version').notNull(),
});

/** hub.shares */
export const shares = hubSchema.table('shares', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  person_id: uuid('person_id'),
  hand: text('hand').$type<ShareHand>().notNull(),
  target: text('target').notNull(),
  mode: text('mode').$type<ShareMode>().notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.site_apis */
export const siteApis = hubSchema.table('site_apis', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  site: text('site').notNull(),
  name: text('name').notNull(),
  what: text('what').notNull(),
  plan: jsonb('plan').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  removed_at: timestamp('removed_at', { withTimezone: true }),
  version: integer('version').notNull(),
});

/** hub.site_flows */
export const siteFlows = hubSchema.table('site_flows', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  site: text('site').notNull(),
  name: text('name').notNull(),
  api: text('api').notNull(),
  key: text('key').notNull(),
  every_minutes: integer('every_minutes').notNull(),
  is_on: boolean('is_on').notNull(),
  state: text('state').$type<SiteFlowState>().notNull(),
  reason: text('reason'),
  told: boolean('told').notNull(),
  removed_at: timestamp('removed_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.sites */
export const sites = hubSchema.table('sites', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  site: text('site').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  removed_at: timestamp('removed_at', { withTimezone: true }),
  version: integer('version').notNull(),
});

/** hub.transfers */
export const transfers = hubSchema.table('transfers', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  script_id: uuid('script_id'),
  direction: text('direction').$type<TransferDirection>().notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size_bytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash').notNull(),
  request_id: text('request_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** hub.workspaces */
export const workspaces = hubSchema.table('workspaces', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hub_id: uuid('hub_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  source: text('source').notNull(),
  from_ref: text('from_ref'),
  branch: text('branch').notNull(),
  path: text('path'),
  base: text('base'),
  state: text('state').$type<WorkspaceState>().notNull(),
  error: text('error'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
  task_id: uuid('task_id'),
  parent_id: uuid('parent_id'),
  merge: text('merge').$type<WorkspaceMerge>(),
  merge_files: text('merge_files').array().notNull(),
  from_remote: boolean('from_remote').notNull(),
  repo: text('repo'),
});
