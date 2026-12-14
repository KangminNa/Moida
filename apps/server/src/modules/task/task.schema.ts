// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, customType, integer, jsonb, pgSchema, real, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { AgentEffort, AgentScope, AgentStatus, AgentTool, AiLoginMethod, AiLoginTool, ApiCallEffect, ApiCallHeldReason, ApiCallStatus, ApiConnectorAuth, ApiConnectorStatus, ApprovalOutcome, ApprovalStatus, ChatDeliver, ChatEffort, ChatPauseEndedHow, ChatStopMode, ChatUpdateKind, ConfigTrialKind, ConfigTrialProposedBy, ConfigTrialStatus, DecisionKind, DecisionOutcomeSource, ExternalToolAuth, ExternalToolStatus, ExternalToolTransport, GoldenTaskKind, GoldenTaskStatus, HookBlockAction, HookBlockSource, HookSetSource, OutputKind, OutsideAgentService, PlanUsagePeriod, PlanUsageStatus, PlanUsageTool, ProfileNoteBlock, ProfileNoteCertainty, ProfileNoteEndedBy, ProfileNoteWrittenBy, ProjectDeploy, ProjectKind, ProjectMapBy, ProjectRunStatus, ProjectRunStopReason, RunUsageMethod, ScheduleDeliver, ScheduleDestination, ScheduleMode, ScheduleTrigger, ServiceRunFormat, ServiceRunStatus, SkillDraftAction, SkillDraftStatus, SkillLessonMarkMark, SkillLessonStatus, SkillLessonWrittenBy, SkillPilotPhase, SkillUseSource, SourceKind, SourceTier, TaskEventKind, TaskRunPromptSource, TaskRunSkillSource, TaskStatus, TaskWaitReason, VerdictKind, VerdictVerdict, WorkItemKind, WorkItemSpecBy, WorkItemStage, WorkItemStagesBy, WorkItemStatus } from './task.tables';

const byteaColumn = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const xid8Column = customType<{ data: string }>({ dataType: () => 'xid8' });
const taskSchema = pgSchema('task');

/** task.agent_revisions */
export const agentRevisions = taskSchema.table('agent_revisions', {
  id: uuid('id').notNull(),
  agent_id: uuid('agent_id').notNull(),
  revision: integer('revision').notNull(),
  settings: jsonb('settings').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.agents */
export const agents = taskSchema.table('agents', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  role: text('role').notNull(),
  tool: text('tool').$type<AgentTool>().notNull(),
  scopes: text('scopes').array().$type<AgentScope[]>().notNull(),
  approval_actions: text('approval_actions').array().notNull(),
  monthly_limit: bigint('monthly_limit', { mode: 'number' }),
  status: text('status').$type<AgentStatus>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  five_hour_limit: bigint('five_hour_limit', { mode: 'number' }),
  plan_stop_percent: integer('plan_stop_percent'),
  settings_revision: integer('settings_revision').notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  runner_id: uuid('runner_id'),
  reviewer_id: uuid('reviewer_id'),
  model: text('model').notNull(),
  effort: text('effort').$type<AgentEffort>().notNull(),
  external_tools: text('external_tools').array().notNull(),
  lead: boolean('lead').notNull(),
  reviewer_approves: boolean('reviewer_approves').notNull(),
  preset: text('preset'),
  review_rounds: smallint('review_rounds').notNull(),
  turn_minutes: smallint('turn_minutes').notNull(),
  turn_tokens: integer('turn_tokens').notNull(),
  turn_runs: smallint('turn_runs').notNull(),
  auto_approve: boolean('auto_approve').notNull(),
});

/** task.ai_logins */
export const aiLogins = taskSchema.table('ai_logins', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  tool: text('tool').$type<AiLoginTool>().notNull(),
  secret: byteaColumn('secret').notNull(),
  nonce: byteaColumn('nonce').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  checked_at: timestamp('checked_at', { withTimezone: true }),
  last_error: text('last_error'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  method: text('method').$type<AiLoginMethod>().notNull(),
});

/** task.ai_prices */
export const aiPrices = taskSchema.table('ai_prices', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  tool: text('tool').notNull(),
  model: text('model').notNull(),
  input_micros: bigint('input_micros', { mode: 'number' }).notNull(),
  output_micros: bigint('output_micros', { mode: 'number' }).notNull(),
  cache_read_micros: bigint('cache_read_micros', { mode: 'number' }).notNull(),
  cache_write_micros: bigint('cache_write_micros', { mode: 'number' }).notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.api_calls */
export const apiCalls = taskSchema.table('api_calls', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  connector_id: uuid('connector_id').notNull(),
  operation: text('operation').notNull(),
  effect: text('effect').$type<ApiCallEffect>().notNull(),
  task_id: uuid('task_id'),
  run_id: uuid('run_id'),
  agent_id: uuid('agent_id'),
  request_id: text('request_id').notNull(),
  input: jsonb('input').notNull(),
  status: text('status').$type<ApiCallStatus>().notNull(),
  held_reason: text('held_reason').$type<ApiCallHeldReason>(),
  approval_id: uuid('approval_id'),
  answer: jsonb('answer'),
  vars: jsonb('vars').notNull(),
  file_urls: text('file_urls').array().notNull(),
  output_ids: uuid('output_ids').array().notNull(),
  error: text('error'),
  polls: integer('polls').notNull(),
  next_at: timestamp('next_at', { withTimezone: true }),
  give_up_at: timestamp('give_up_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  finished_at: timestamp('finished_at', { withTimezone: true }),
});

/** task.api_connectors */
export const apiConnectors = taskSchema.table('api_connectors', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  base: text('base').notNull(),
  spec: jsonb('spec').notNull(),
  pending_spec: jsonb('pending_spec'),
  history: jsonb('history').notNull(),
  secret: byteaColumn('secret'),
  nonce: byteaColumn('nonce'),
  status: text('status').$type<ApiConnectorStatus>().notNull(),
  daily_max: integer('daily_max').notNull(),
  source: jsonb('source').notNull(),
  note: text('note').notNull(),
  proposed_by: uuid('proposed_by'),
  last_used_at: timestamp('last_used_at', { withTimezone: true }),
  last_error: text('last_error'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  auth: text('auth').$type<ApiConnectorAuth>().notNull(),
  oauth: jsonb('oauth').notNull(),
  oauth_pending: text('oauth_pending'),
  token: byteaColumn('token'),
  token_nonce: byteaColumn('token_nonce'),
  token_expires_at: timestamp('token_expires_at', { withTimezone: true }),
  token_refresh_at: timestamp('token_refresh_at', { withTimezone: true }),
  oauth_error: text('oauth_error'),
  oauth_client_id: text('oauth_client_id'),
  oauth_client_secret: byteaColumn('oauth_client_secret'),
  oauth_client_nonce: byteaColumn('oauth_client_nonce'),
});

/** task.approvals */
export const approvals = taskSchema.table('approvals', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id'),
  agent_id: uuid('agent_id'),
  action: text('action').notNull(),
  target_kind: text('target_kind').notNull(),
  target_id: uuid('target_id').notNull(),
  target_version: integer('target_version').notNull(),
  status: text('status').$type<ApprovalStatus>().notNull(),
  decided_by: uuid('decided_by'),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  note: text('note'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  chat_id: uuid('chat_id'),
  card_id: uuid('card_id'),
  payload: jsonb('payload'),
  inspected_at: timestamp('inspected_at', { withTimezone: true }),
  agent_decided: boolean('agent_decided').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  outcome: text('outcome').$type<ApprovalOutcome>(),
  outcome_error: text('outcome_error'),
  outcome_at: timestamp('outcome_at', { withTimezone: true }),
});

/** task.chat_pauses */
export const chatPauses = taskSchema.table('chat_pauses', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  started_at: timestamp('started_at', { withTimezone: true }).notNull(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  ended_how: text('ended_how').$type<ChatPauseEndedHow>(),
  version: integer('version').notNull(),
});

/** task.chat_updates */
export const chatUpdates = taskSchema.table('chat_updates', {
  id: uuid('id').notNull(),
  n: bigint('n', { mode: 'number' }).notNull(),
  tx: xid8Column('tx').notNull(),
  space_id: uuid('space_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  kind: text('kind').$type<ChatUpdateKind>().notNull(),
  task_id: uuid('task_id'),
  agent_id: uuid('agent_id'),
  text: text('text').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  choices: uuid('choices').array(),
  data: jsonb('data'),
});

/** task.chats */
export const chats = taskSchema.table('chats', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  agent_id: uuid('agent_id'),
  title: text('title').notNull(),
  turns: integer('turns').notNull(),
  request_id: text('request_id').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  device_id: uuid('device_id'),
  goal: text('goal'),
  project: text('project'),
  deliver: text('deliver').$type<ChatDeliver>(),
  pending: text('pending'),
  model: text('model'),
  effort: text('effort').$type<ChatEffort>(),
  pending_refs: jsonb('pending_refs'),
  app_id: uuid('app_id'),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  stop_mode: text('stop_mode').$type<ChatStopMode>().notNull(),
  pinned_at: timestamp('pinned_at', { withTimezone: true }),
  project_id: uuid('project_id'),
  room_id: uuid('room_id'),
  service_key_id: uuid('service_key_id'),
});

/** task.config_trials */
export const configTrials = taskSchema.table('config_trials', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<ConfigTrialKind>().notNull(),
  agent_id: uuid('agent_id'),
  candidate: text('candidate').notNull(),
  current: text('current').notNull(),
  reason: text('reason').notNull(),
  proposed_by: text('proposed_by').$type<ConfigTrialProposedBy>().notNull(),
  source_task_id: uuid('source_task_id'),
  status: text('status').$type<ConfigTrialStatus>().notNull(),
  cost_margin: integer('cost_margin').notNull(),
  result: jsonb('result').notNull(),
  note: text('note').notNull(),
  started_at: timestamp('started_at', { withTimezone: true }),
  pilot_started_at: timestamp('pilot_started_at', { withTimezone: true }),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.decision_outcomes */
export const decisionOutcomes = taskSchema.table('decision_outcomes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  decision_id: uuid('decision_id').notNull(),
  score: smallint('score'),
  note: text('note').notNull(),
  source: text('source').$type<DecisionOutcomeSource>().notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.decisions */
export const decisions = taskSchema.table('decisions', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  chat_id: uuid('chat_id'),
  task_id: uuid('task_id'),
  agent_id: uuid('agent_id'),
  kind: text('kind').$type<DecisionKind>().notNull(),
  code: text('code').notNull(),
  choice: jsonb('choice').notNull(),
  rejected: jsonb('rejected').notNull(),
  reason: text('reason').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.external_tools */
export const externalTools = taskSchema.table('external_tools', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  url: text('url').notNull(),
  header_name: text('header_name'),
  secret: byteaColumn('secret'),
  nonce: byteaColumn('nonce'),
  status: text('status').$type<ExternalToolStatus>().notNull(),
  note: text('note').notNull(),
  proposed_by: uuid('proposed_by'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  catalog: jsonb('catalog').notNull(),
  checked_at: timestamp('checked_at', { withTimezone: true }),
  check_error: text('check_error'),
  last_used_at: timestamp('last_used_at', { withTimezone: true }),
  last_failed_at: timestamp('last_failed_at', { withTimezone: true }),
  last_error: text('last_error'),
  auth: text('auth').$type<ExternalToolAuth>().notNull(),
  oauth: jsonb('oauth').notNull(),
  oauth_pending: text('oauth_pending'),
  token: byteaColumn('token'),
  token_nonce: byteaColumn('token_nonce'),
  token_expires_at: timestamp('token_expires_at', { withTimezone: true }),
  token_refresh_at: timestamp('token_refresh_at', { withTimezone: true }),
  oauth_error: text('oauth_error'),
  catalog_pending: jsonb('catalog_pending'),
  catalog_changed_at: timestamp('catalog_changed_at', { withTimezone: true }),
  oauth_client_id: text('oauth_client_id'),
  oauth_client_secret: byteaColumn('oauth_client_secret'),
  oauth_client_nonce: byteaColumn('oauth_client_nonce'),
  transport: text('transport').$type<ExternalToolTransport>().notNull(),
  package: text('package'),
  args: jsonb('args').notNull(),
  env_names: text('env_names').array().notNull(),
  env: byteaColumn('env'),
  env_nonce: byteaColumn('env_nonce'),
  integrity: text('integrity'),
  oauth_scope: text('oauth_scope'),
});

/** task.golden_tasks */
export const goldenTasks = taskSchema.table('golden_tasks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  source_task_id: uuid('source_task_id').notNull(),
  agent_id: uuid('agent_id').notNull(),
  title: text('title').notNull(),
  instruction: text('instruction').notNull(),
  criteria: text('criteria').array().notNull(),
  status: text('status').$type<GoldenTaskStatus>().notNull(),
  note: text('note'),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  kind: text('kind').$type<GoldenTaskKind>().notNull(),
});

/** task.hook_blocks */
export const hookBlocks = taskSchema.table('hook_blocks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id'),
  task_id: uuid('task_id').notNull(),
  tool: text('tool').notNull(),
  action: text('action').$type<HookBlockAction>().notNull(),
  source: text('source').$type<HookBlockSource>().notNull(),
  reason: text('reason').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.hook_sets */
export const hookSets = taskSchema.table('hook_sets', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id'),
  source: text('source').$type<HookSetSource>().notNull(),
  hooks: jsonb('hooks').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.output_shares */
export const outputShares = taskSchema.table('output_shares', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  output_id: uuid('output_id').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** task.outputs */
export const outputs = taskSchema.table('outputs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id'),
  run_id: uuid('run_id'),
  name: text('name').notNull(),
  kind: text('kind').$type<OutputKind>().notNull(),
  mime: text('mime').notNull(),
  size_bytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  purge_after: timestamp('purge_after', { withTimezone: true }),
  card_id: uuid('card_id'),
  shot: boolean('shot').notNull(),
});

/** task.outside_agents */
export const outsideAgents = taskSchema.table('outside_agents', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  agent_id: uuid('agent_id').notNull(),
  service: text('service').$type<OutsideAgentService>().notNull(),
  api_connector_id: uuid('api_connector_id'),
  external_tool_id: uuid('external_tool_id'),
  site_id: uuid('site_id'),
  browser_on: boolean('browser_on').notNull(),
  private_refs: boolean('private_refs').notNull(),
  daily_max: integer('daily_max').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.plan_usage */
export const planUsage = taskSchema.table('plan_usage', {
  space_id: uuid('space_id').notNull(),
  tool: text('tool').$type<PlanUsageTool>().notNull(),
  period: text('period').$type<PlanUsagePeriod>().notNull(),
  percent: integer('percent').notNull(),
  resets_at: timestamp('resets_at', { withTimezone: true }).notNull(),
  status: text('status').$type<PlanUsageStatus>(),
  seen_at: timestamp('seen_at', { withTimezone: true }).notNull(),
});

/** task.profile_notes */
export const profileNotes = taskSchema.table('profile_notes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  block: text('block').$type<ProfileNoteBlock>().notNull(),
  body: text('body').notNull(),
  certainty: text('certainty').$type<ProfileNoteCertainty>().notNull(),
  written_by: text('written_by').$type<ProfileNoteWrittenBy>().notNull(),
  source: text('source'),
  approval_id: uuid('approval_id'),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  ended_by: text('ended_by').$type<ProfileNoteEndedBy>(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.project_run_checks */
export const projectRunChecks = taskSchema.table('project_run_checks', {
  id: uuid('id').notNull(),
  run_id: uuid('run_id').notNull(),
  turn: integer('turn').notNull(),
  results: jsonb('results').notNull(),
  passed: integer('passed').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.project_runs */
export const projectRuns = taskSchema.table('project_runs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  request_id: text('request_id').notNull(),
  goal: text('goal').notNull(),
  done: jsonb('done').notNull(),
  budget: jsonb('budget').notNull(),
  status: text('status').$type<ProjectRunStatus>().notNull(),
  stop_reason: text('stop_reason').$type<ProjectRunStopReason>(),
  turns: integer('turns').notNull(),
  best_passed: integer('best_passed').notNull(),
  stalled: integer('stalled').notNull(),
  version: integer('version').notNull(),
  started_at: timestamp('started_at', { withTimezone: true }).notNull(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.project_tool_revisions */
export const projectToolRevisions = taskSchema.table('project_tool_revisions', {
  id: uuid('id').notNull(),
  tool_id: uuid('tool_id').notNull(),
  revision: integer('revision').notNull(),
  description: text('description').notNull(),
  run: text('run').notNull(),
  files: jsonb('files').notNull(),
  task_id: uuid('task_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.project_tools */
export const projectTools = taskSchema.table('project_tools', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  run: text('run').notNull(),
  files: jsonb('files').notNull(),
  revision: integer('revision').notNull(),
  made_by_task: uuid('made_by_task').notNull(),
  version: integer('version').notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.projects */
export const projects = taskSchema.table('projects', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<ProjectKind>().notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  description: text('description').notNull(),
  repo_id: uuid('repo_id'),
  app_id: uuid('app_id'),
  map: text('map').notNull(),
  stack: text('stack').array().notNull(),
  commands: jsonb('commands').notNull(),
  deploy: text('deploy').$type<ProjectDeploy>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  archived_at: timestamp('archived_at', { withTimezone: true }),
  map_by: text('map_by').$type<ProjectMapBy>(),
  hosts: text('hosts').array().notNull(),
  hosts_blocked: text('hosts_blocked').array().notNull(),
  self_fix: boolean('self_fix').notNull(),
});

/** task.run_usage */
export const runUsage = taskSchema.table('run_usage', {
  run_id: uuid('run_id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id').notNull(),
  agent_id: uuid('agent_id'),
  tool: text('tool').notNull(),
  model: text('model'),
  method: text('method').$type<RunUsageMethod>().notNull(),
  input_tokens: bigint('input_tokens', { mode: 'number' }).notNull(),
  output_tokens: bigint('output_tokens', { mode: 'number' }).notNull(),
  cache_read_tokens: bigint('cache_read_tokens', { mode: 'number' }).notNull(),
  cache_write_tokens: bigint('cache_write_tokens', { mode: 'number' }).notNull(),
  cost_micros: bigint('cost_micros', { mode: 'number' }),
  started_at: timestamp('started_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.runners */
export const runners = taskSchema.table('runners', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  device_id: uuid('device_id').notNull(),
  accepting: boolean('accepting').notNull(),
  last_seen_at: timestamp('last_seen_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  sandbox: boolean('sandbox').notNull(),
  browser: boolean('browser').notNull(),
  concurrency: smallint('concurrency'),
  engines: text('engines').array().notNull(),
});

/** task.schedules */
export const schedules = taskSchema.table('schedules', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  title: text('title').notNull(),
  agent_id: uuid('agent_id'),
  mode: text('mode').$type<ScheduleMode>().notNull(),
  at_minute: integer('at_minute'),
  weekdays: integer('weekdays').array().notNull(),
  every_hours: integer('every_hours'),
  time_zone: text('time_zone').notNull(),
  instruction: text('instruction').notNull(),
  daily_max: integer('daily_max').notNull(),
  run_day: text('run_day'),
  day_runs: integer('day_runs').notNull(),
  enabled: boolean('enabled').notNull(),
  next_run_at: timestamp('next_run_at', { withTimezone: true }),
  last_run_at: timestamp('last_run_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  page_id: uuid('page_id'),
  destination: text('destination').$type<ScheduleDestination>().notNull(),
  deliver: text('deliver').$type<ScheduleDeliver>(),
  rules: text('rules').notNull(),
  trigger: text('trigger').$type<ScheduleTrigger>().notNull(),
  after_id: uuid('after_id'),
  chat_id: uuid('chat_id'),
  every_minutes: integer('every_minutes'),
  mail: boolean('mail').notNull(),
  run_at: timestamp('run_at', { withTimezone: true }),
  project_id: uuid('project_id'),
  room_id: uuid('room_id'),
});

/** task.service_keys */
export const serviceKeys = taskSchema.table('service_keys', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id').notNull(),
  label: text('label').notNull(),
  token_hash: text('token_hash').notNull(),
  request_id: text('request_id').notNull(),
  webhook_url: text('webhook_url'),
  budget_micros: bigint('budget_micros', { mode: 'number' }).notNull(),
  concurrency: integer('concurrency').notNull(),
  queue_max: integer('queue_max').notNull(),
  last_used_at: timestamp('last_used_at', { withTimezone: true }),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.service_runs */
export const serviceRuns = taskSchema.table('service_runs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  key_id: uuid('key_id').notNull(),
  request_id: text('request_id').notNull(),
  body_hash: text('body_hash').notNull(),
  label: text('label'),
  instruction: text('instruction').notNull(),
  input: jsonb('input'),
  format: text('format').$type<ServiceRunFormat>().notNull(),
  status: text('status').$type<ServiceRunStatus>().notNull(),
  chat_id: uuid('chat_id'),
  result_text: text('result_text'),
  result_json: jsonb('result_json'),
  error: text('error'),
  cost_micros: bigint('cost_micros', { mode: 'number' }),
  started_at: timestamp('started_at', { withTimezone: true }),
  finished_at: timestamp('finished_at', { withTimezone: true }),
  notified_at: timestamp('notified_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  done_when: text('done_when').array().notNull(),
  must_not: text('must_not').array().notNull(),
  output_schema: jsonb('output_schema'),
});

/** task.skill_drafts */
export const skillDrafts = taskSchema.table('skill_drafts', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id'),
  agent_id: uuid('agent_id'),
  request_id: text('request_id').notNull(),
  action: text('action').$type<SkillDraftAction>().notNull(),
  name: text('name').notNull(),
  roles: text('roles').array().notNull(),
  description: text('description').notNull(),
  body: text('body'),
  source_url: text('source_url'),
  base_hash: text('base_hash'),
  note: text('note').notNull(),
  status: text('status').$type<SkillDraftStatus>().notNull(),
  revision: integer('revision'),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** task.skill_lesson_marks */
export const skillLessonMarks = taskSchema.table('skill_lesson_marks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  lesson_id: uuid('lesson_id').notNull(),
  source: text('source').notNull(),
  mark: text('mark').$type<SkillLessonMarkMark>().notNull(),
  task_id: uuid('task_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.skill_lessons */
export const skillLessons = taskSchema.table('skill_lessons', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  skill: text('skill').notNull(),
  seq: integer('seq').notNull(),
  body: text('body').notNull(),
  status: text('status').$type<SkillLessonStatus>().notNull(),
  seen: integer('seen').notNull(),
  helpful: integer('helpful').notNull(),
  harmful: integer('harmful').notNull(),
  source_task_id: uuid('source_task_id'),
  written_by: text('written_by').$type<SkillLessonWrittenBy>().notNull(),
  replaced_by: uuid('replaced_by'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  retired_at: timestamp('retired_at', { withTimezone: true }),
});

/** task.skill_revisions */
export const skillRevisions = taskSchema.table('skill_revisions', {
  id: uuid('id').notNull(),
  skill_id: uuid('skill_id').notNull(),
  revision: integer('revision').notNull(),
  files: jsonb('files').notNull(),
  hash: text('hash').notNull(),
  based_on: text('based_on'),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.skill_uses */
export const skillUses = taskSchema.table('skill_uses', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id').notNull(),
  agent_id: uuid('agent_id').notNull(),
  skill: text('skill').notNull(),
  source: text('source').$type<SkillUseSource>().notNull(),
  revision: integer('revision'),
  hash: text('hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.skills */
export const skills = taskSchema.table('skills', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  active_revision: integer('active_revision'),
  revisions: integer('revisions').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  retired_at: timestamp('retired_at', { withTimezone: true }),
  pilot_revision: integer('pilot_revision'),
  pilot_started_at: timestamp('pilot_started_at', { withTimezone: true }),
  pilot_draft_id: uuid('pilot_draft_id'),
  pilot_phase: text('pilot_phase').$type<SkillPilotPhase>(),
});

/** task.sources */
export const sources = taskSchema.table('sources', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id').notNull(),
  kind: text('kind').$type<SourceKind>().notNull(),
  via: text('via').notNull(),
  url: text('url'),
  asked: text('asked'),
  title: text('title'),
  query: text('query'),
  tier: text('tier').$type<SourceTier>(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.task_events */
export const taskEvents = taskSchema.table('task_events', {
  id: bigint('id', { mode: 'number' }).notNull(),
  task_id: uuid('task_id').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
  kind: text('kind').$type<TaskEventKind>().notNull(),
  body: text('body').notNull(),
  tokens: integer('tokens').notNull(),
});

/** task.task_runs */
export const taskRuns = taskSchema.table('task_runs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id').notNull(),
  seq: integer('seq').notNull(),
  runner_id: uuid('runner_id').notNull(),
  agent_id: uuid('agent_id'),
  agent_revision: integer('agent_revision'),
  skill: text('skill'),
  skill_source: text('skill_source').$type<TaskRunSkillSource>(),
  skill_revision: integer('skill_revision'),
  skill_hash: text('skill_hash'),
  runner_build: text('runner_build'),
  cli_version: text('cli_version'),
  model: text('model'),
  started_at: timestamp('started_at', { withTimezone: true }).notNull(),
  prompt_source: text('prompt_source').$type<TaskRunPromptSource>(),
  prompt_revision: integer('prompt_revision'),
  prompt_hash: text('prompt_hash'),
  lineage: text('lineage'),
  cli_session: text('cli_session'),
  resumed: boolean('resumed'),
});

/** task.tasks */
export const tasks = taskSchema.table('tasks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  agent_id: uuid('agent_id'),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  instruction: text('instruction').notNull(),
  payload: jsonb('payload').notNull(),
  result: jsonb('result'),
  target_kind: text('target_kind'),
  target_id: uuid('target_id'),
  base_version: integer('base_version'),
  status: text('status').$type<TaskStatus>().notNull(),
  priority: integer('priority').notNull(),
  lease_until: timestamp('lease_until', { withTimezone: true }),
  leased_by: uuid('leased_by'),
  attempts: integer('attempts').notNull(),
  request_id: text('request_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  finished_at: timestamp('finished_at', { withTimezone: true }),
  parent_id: uuid('parent_id'),
  depth: integer('depth').notNull(),
  wait_reason: text('wait_reason').$type<TaskWaitReason>(),
  rounds: integer('rounds').notNull(),
  wait_until: timestamp('wait_until', { withTimezone: true }),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
});

/** task.verdicts */
export const verdicts = taskSchema.table('verdicts', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id').notNull(),
  agent_id: uuid('agent_id').notNull(),
  kind: text('kind').$type<VerdictKind>().notNull(),
  target: text('target').notNull(),
  round: integer('round').notNull(),
  verdict: text('verdict').$type<VerdictVerdict>().notNull(),
  score: real('score'),
  low: integer('low'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.web_finds */
export const webFinds = taskSchema.table('web_finds', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  q: text('q').notNull(),
  conditions: jsonb('conditions').notNull(),
  result: jsonb('result'),
  done_at: timestamp('done_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  follows_id: uuid('follows_id'),
  logins: jsonb('logins').notNull(),
  project_id: uuid('project_id'),
});

/** task.work_item_specs */
export const workItemSpecs = taskSchema.table('work_item_specs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  work_item_id: uuid('work_item_id').notNull(),
  revision: integer('revision').notNull(),
  body: text('body').notNull(),
  by: text('by').$type<WorkItemSpecBy>().notNull(),
  task_id: uuid('task_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** task.work_items */
export const workItems = taskSchema.table('work_items', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id').notNull(),
  title: text('title').notNull(),
  kind: text('kind').$type<WorkItemKind>().notNull(),
  status: text('status').$type<WorkItemStatus>().notNull(),
  stage: text('stage').$type<WorkItemStage>(),
  stages: text('stages').array().notNull(),
  stages_by: text('stages_by').$type<WorkItemStagesBy>(),
  description: text('description').notNull(),
  done_when: text('done_when').array().notNull(),
  chat_id: uuid('chat_id'),
  issue_url: text('issue_url'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  closed_at: timestamp('closed_at', { withTimezone: true }),
  design_output_id: uuid('design_output_id'),
  room_id: uuid('room_id'),
});
