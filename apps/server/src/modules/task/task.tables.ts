// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** task.agent_revisions */
export interface AgentRevisionRow {
  id: string;
  agent_id: string;
  revision: number;
  settings: unknown;
  created_at: Date;
}
export type AgentRevisionNew = Partial<AgentRevisionRow> & Pick<AgentRevisionRow, 'id' | 'agent_id' | 'revision' | 'settings'>;

/** task.agents.tool (값 목록 CHECK) */
export const AGENT_TOOL = ['claude', 'codex', 'gemini'] as const;
export type AgentTool = (typeof AGENT_TOOL)[number];
/** task.agents.scopes (값 목록 CHECK) */
export const AGENT_SCOPE = ['upload', 'read_public', 'read_all', 'write', 'browse', 'code', 'make'] as const;
export type AgentScope = (typeof AGENT_SCOPE)[number];
/** task.agents.status (값 목록 CHECK) */
export const AGENT_STATUS = ['active', 'paused'] as const;
export type AgentStatus = (typeof AGENT_STATUS)[number];
/** task.agents.effort (값 목록 CHECK) */
export const AGENT_EFFORT = ['', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AgentEffort = (typeof AGENT_EFFORT)[number];
/** task.agents */
export interface AgentRow {
  id: string;
  space_id: string;
  name: string;
  role: string;
  tool: AgentTool;
  scopes: readonly AgentScope[];
  approval_actions: readonly string[];
  monthly_limit: number | null;
  status: AgentStatus;
  version: number;
  created_at: Date;
  five_hour_limit: number | null;
  plan_stop_percent: number | null;
  settings_revision: number;
  deleted_at: Date | null;
  reviewer_id: string | null;
  model: string;
  effort: AgentEffort;
  external_tools: readonly string[];
  lead: boolean;
  reviewer_approves: boolean;
  preset: string | null;
  review_rounds: number;
  turn_minutes: number;
  turn_tokens: number;
  turn_runs: number;
  auto_approve: boolean;
}
export type AgentNew = Partial<AgentRow> & Pick<AgentRow, 'id' | 'space_id' | 'name' | 'tool'>;

/** task.ai_logins.tool (값 목록 CHECK) */
export const AI_LOGIN_TOOL = ['claude', 'codex', 'gemini'] as const;
export type AiLoginTool = (typeof AI_LOGIN_TOOL)[number];
/** task.ai_logins.method (값 목록 CHECK) */
export const AI_LOGIN_METHOD = ['subscription', 'api_key'] as const;
export type AiLoginMethod = (typeof AI_LOGIN_METHOD)[number];
/** task.ai_logins */
export interface AiLoginRow {
  id: string;
  space_id: string;
  tool: AiLoginTool;
  secret: Buffer;
  nonce: Buffer;
  expires_at: Date | null;
  checked_at: Date | null;
  last_error: string | null;
  version: number;
  created_at: Date;
  method: AiLoginMethod;
}
export type AiLoginNew = Partial<AiLoginRow> & Pick<AiLoginRow, 'id' | 'space_id' | 'tool' | 'secret' | 'nonce'>;

/** task.ai_prices */
export interface AiPriceRow {
  id: string;
  space_id: string;
  tool: string;
  model: string;
  input_micros: number;
  output_micros: number;
  cache_read_micros: number;
  cache_write_micros: number;
  version: number;
  created_at: Date;
}
export type AiPriceNew = Partial<AiPriceRow> & Pick<AiPriceRow, 'id' | 'space_id' | 'tool' | 'input_micros' | 'output_micros' | 'cache_read_micros' | 'cache_write_micros'>;

/** task.api_calls.effect (값 목록 CHECK) */
export const API_CALL_EFFECT = ['read', 'spend', 'write'] as const;
export type ApiCallEffect = (typeof API_CALL_EFFECT)[number];
/** task.api_calls.status (값 목록 CHECK) */
export const API_CALL_STATUS = ['held', 'running', 'polling', 'fetching', 'done', 'failed', 'refused'] as const;
export type ApiCallStatus = (typeof API_CALL_STATUS)[number];
/** task.api_calls.held_reason (값 목록 CHECK) */
export const API_CALL_HELD_REASON = ['write', 'limit'] as const;
export type ApiCallHeldReason = (typeof API_CALL_HELD_REASON)[number];
/** task.api_calls */
export interface ApiCallRow {
  id: string;
  space_id: string;
  connector_id: string;
  operation: string;
  effect: ApiCallEffect;
  task_id: string | null;
  run_id: string | null;
  agent_id: string | null;
  request_id: string;
  input: unknown;
  status: ApiCallStatus;
  held_reason: ApiCallHeldReason | null;
  approval_id: string | null;
  answer: unknown | null;
  vars: unknown;
  file_urls: readonly string[];
  output_ids: readonly string[];
  error: string | null;
  polls: number;
  next_at: Date | null;
  give_up_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  finished_at: Date | null;
}
export type ApiCallNew = Partial<ApiCallRow> & Pick<ApiCallRow, 'id' | 'space_id' | 'connector_id' | 'operation' | 'effect' | 'request_id' | 'status'>;

/** task.api_connectors.status (값 목록 CHECK) */
export const API_CONNECTOR_STATUS = ['proposed', 'active', 'off'] as const;
export type ApiConnectorStatus = (typeof API_CONNECTOR_STATUS)[number];
/** task.api_connectors.auth (값 목록 CHECK) */
export const API_CONNECTOR_AUTH = ['header', 'oauth'] as const;
export type ApiConnectorAuth = (typeof API_CONNECTOR_AUTH)[number];
/** task.api_connectors */
export interface ApiConnectorRow {
  id: string;
  space_id: string;
  name: string;
  title: string;
  base: string;
  spec: unknown;
  pending_spec: unknown | null;
  history: unknown;
  secret: Buffer | null;
  nonce: Buffer | null;
  status: ApiConnectorStatus;
  daily_max: number;
  source: unknown;
  note: string;
  proposed_by: string | null;
  last_used_at: Date | null;
  last_error: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  auth: ApiConnectorAuth;
  oauth: unknown;
  oauth_pending: string | null;
  token: Buffer | null;
  token_nonce: Buffer | null;
  token_expires_at: Date | null;
  token_refresh_at: Date | null;
  oauth_error: string | null;
  oauth_client_id: string | null;
  oauth_client_secret: Buffer | null;
  oauth_client_nonce: Buffer | null;
}
export type ApiConnectorNew = Partial<ApiConnectorRow> & Pick<ApiConnectorRow, 'id' | 'space_id' | 'name' | 'title' | 'base' | 'spec'>;

/** task.approvals.status (값 목록 CHECK) */
export const APPROVAL_STATUS = ['pending', 'revision_requested', 'approved', 'rejected', 'cancelled'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUS)[number];
/** task.approvals.outcome (값 목록 CHECK) */
export const APPROVAL_OUTCOME = ['done', 'failed'] as const;
export type ApprovalOutcome = (typeof APPROVAL_OUTCOME)[number];
/** task.approvals */
export interface ApprovalRow {
  id: string;
  space_id: string;
  task_id: string | null;
  agent_id: string | null;
  action: string;
  target_kind: string;
  target_id: string;
  target_version: number;
  status: ApprovalStatus;
  decided_by: string | null;
  decided_at: Date | null;
  note: string | null;
  version: number;
  created_at: Date;
  chat_id: string | null;
  card_id: string | null;
  payload: unknown | null;
  inspected_at: Date | null;
  agent_decided: boolean;
  expires_at: Date | null;
  outcome: ApprovalOutcome | null;
  outcome_error: string | null;
  outcome_at: Date | null;
}
export type ApprovalNew = Partial<ApprovalRow> & Pick<ApprovalRow, 'id' | 'space_id' | 'action' | 'target_kind' | 'target_id' | 'target_version'>;

/** task.chat_pauses.ended_how (값 목록 CHECK) */
export const CHAT_PAUSE_ENDED_HOW = ['resumed', 'stopped'] as const;
export type ChatPauseEndedHow = (typeof CHAT_PAUSE_ENDED_HOW)[number];
/** task.chat_pauses */
export interface ChatPauseRow {
  id: string;
  space_id: string;
  chat_id: string;
  started_at: Date;
  ended_at: Date | null;
  ended_how: ChatPauseEndedHow | null;
  version: number;
}
export type ChatPauseNew = Partial<ChatPauseRow> & Pick<ChatPauseRow, 'id' | 'space_id' | 'chat_id'>;

/** task.chat_updates.kind (값 목록 CHECK) */
export const CHAT_UPDATE_KIND = ['member_done', 'member_failed', 'progress', 'decision', 'assumption', 'appended', 'reply', 'final', 'failed', 'review', 'question', 'routed', 'heard'] as const;
export type ChatUpdateKind = (typeof CHAT_UPDATE_KIND)[number];
/** task.chat_updates */
export interface ChatUpdateRow {
  id: string;
  n: number;
  tx: string;
  space_id: string;
  chat_id: string;
  kind: ChatUpdateKind;
  task_id: string | null;
  agent_id: string | null;
  text: string;
  created_at: Date;
  choices: readonly string[] | null;
  data: unknown | null;
}
export type ChatUpdateNew = Partial<ChatUpdateRow> & Pick<ChatUpdateRow, 'id' | 'space_id' | 'chat_id' | 'kind' | 'text'>;

/** task.chats.deliver (값 목록 CHECK) */
export const CHAT_DELIVER = ['answer', 'file', 'html', 'app_code', 'blog', 'browser', 'code', 'setting'] as const;
export type ChatDeliver = (typeof CHAT_DELIVER)[number];
/** task.chats.effort (값 목록 CHECK) */
export const CHAT_EFFORT = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ChatEffort = (typeof CHAT_EFFORT)[number];
/** task.chats.stop_mode (값 목록 CHECK) */
export const CHAT_STOP_MODE = ['all', 'confirm', 'end'] as const;
export type ChatStopMode = (typeof CHAT_STOP_MODE)[number];
/** task.chats.asked_from (값 목록 CHECK) */
export const CHAT_ASKED_FROM = ['claude_code', 'codex', 'app'] as const;
export type ChatAskedFrom = (typeof CHAT_ASKED_FROM)[number];
/** task.chats.kind (값 목록 CHECK) */
export const CHAT_KIND = ['code', 'desktop'] as const;
export type ChatKind = (typeof CHAT_KIND)[number];
/** task.chats */
export interface ChatRow {
  id: string;
  space_id: string;
  agent_id: string | null;
  title: string;
  turns: number;
  request_id: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  device_id: string | null;
  goal: string | null;
  project: string | null;
  deliver: ChatDeliver | null;
  pending: string | null;
  model: string | null;
  effort: ChatEffort | null;
  pending_refs: unknown | null;
  app_id: string | null;
  deleted_at: Date | null;
  stop_mode: ChatStopMode;
  pinned_at: Date | null;
  project_id: string | null;
  target_hub_id: string | null;
  work_dir: string | null;
  workspace_id: string | null;
  work_branch: string | null;
  work_path: string | null;
  owner_id: string | null;
  taken_chat_id: string | null;
  taken_session_id: string | null;
  taken_turn: number | null;
  asked_from: ChatAskedFrom | null;
  kind: ChatKind | null;
}
export type ChatNew = Partial<ChatRow> & Pick<ChatRow, 'id' | 'space_id' | 'title' | 'request_id'>;

/** task.decision_outcomes.source (값 목록 CHECK) */
export const DECISION_OUTCOME_SOURCE = ['review', 'owner'] as const;
export type DecisionOutcomeSource = (typeof DECISION_OUTCOME_SOURCE)[number];
/** task.decision_outcomes */
export interface DecisionOutcomeRow {
  id: string;
  space_id: string;
  decision_id: string;
  score: number | null;
  note: string;
  source: DecisionOutcomeSource;
  created_at: Date;
}
export type DecisionOutcomeNew = Partial<DecisionOutcomeRow> & Pick<DecisionOutcomeRow, 'id' | 'space_id' | 'decision_id' | 'source'>;

/** task.decisions.kind (값 목록 CHECK) */
export const DECISION_KIND = ['delegate', 'approve', 'stop', 'note'] as const;
export type DecisionKind = (typeof DECISION_KIND)[number];
/** task.decisions */
export interface DecisionRow {
  id: string;
  space_id: string;
  chat_id: string | null;
  task_id: string | null;
  agent_id: string | null;
  kind: DecisionKind;
  code: string;
  choice: unknown;
  rejected: unknown;
  reason: string;
  created_at: Date;
}
export type DecisionNew = Partial<DecisionRow> & Pick<DecisionRow, 'id' | 'space_id' | 'kind' | 'code'>;

/** task.external_tools.status (값 목록 CHECK) */
export const EXTERNAL_TOOL_STATUS = ['proposed', 'active', 'off'] as const;
export type ExternalToolStatus = (typeof EXTERNAL_TOOL_STATUS)[number];
/** task.external_tools.auth (값 목록 CHECK) */
export const EXTERNAL_TOOL_AUTH = ['header', 'oauth'] as const;
export type ExternalToolAuth = (typeof EXTERNAL_TOOL_AUTH)[number];
/** task.external_tools.transport (값 목록 CHECK) */
export const EXTERNAL_TOOL_TRANSPORT = ['http', 'stdio'] as const;
export type ExternalToolTransport = (typeof EXTERNAL_TOOL_TRANSPORT)[number];
/** task.external_tools */
export interface ExternalToolRow {
  id: string;
  space_id: string;
  name: string;
  title: string;
  url: string;
  header_name: string | null;
  secret: Buffer | null;
  nonce: Buffer | null;
  status: ExternalToolStatus;
  note: string;
  proposed_by: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  catalog: unknown;
  checked_at: Date | null;
  check_error: string | null;
  last_used_at: Date | null;
  last_failed_at: Date | null;
  last_error: string | null;
  auth: ExternalToolAuth;
  oauth: unknown;
  oauth_pending: string | null;
  token: Buffer | null;
  token_nonce: Buffer | null;
  token_expires_at: Date | null;
  token_refresh_at: Date | null;
  oauth_error: string | null;
  catalog_pending: unknown | null;
  catalog_changed_at: Date | null;
  oauth_client_id: string | null;
  oauth_client_secret: Buffer | null;
  oauth_client_nonce: Buffer | null;
  transport: ExternalToolTransport;
  package: string | null;
  args: unknown;
  env_names: readonly string[];
  env: Buffer | null;
  env_nonce: Buffer | null;
  integrity: string | null;
  oauth_scope: string | null;
}
export type ExternalToolNew = Partial<ExternalToolRow> & Pick<ExternalToolRow, 'id' | 'space_id' | 'name' | 'title' | 'url'>;

/** task.hook_blocks.action (값 목록 CHECK) */
export const HOOK_BLOCK_ACTION = ['block', 'ask'] as const;
export type HookBlockAction = (typeof HOOK_BLOCK_ACTION)[number];
/** task.hook_blocks.source (값 목록 CHECK) */
export const HOOK_BLOCK_SOURCE = ['moida', 'project', 'repo'] as const;
export type HookBlockSource = (typeof HOOK_BLOCK_SOURCE)[number];
/** task.hook_blocks */
export interface HookBlockRow {
  id: string;
  space_id: string;
  project_id: string | null;
  task_id: string;
  tool: string;
  action: HookBlockAction;
  source: HookBlockSource;
  reason: string;
  created_at: Date;
}
export type HookBlockNew = Partial<HookBlockRow> & Pick<HookBlockRow, 'id' | 'space_id' | 'task_id' | 'tool' | 'action' | 'source'>;

/** task.hook_sets.source (값 목록 CHECK) */
export const HOOK_SET_SOURCE = ['moida', 'project', 'repo'] as const;
export type HookSetSource = (typeof HOOK_SET_SOURCE)[number];
/** task.hook_sets */
export interface HookSetRow {
  id: string;
  space_id: string;
  project_id: string | null;
  source: HookSetSource;
  hooks: unknown;
  version: number;
  created_at: Date;
  updated_at: Date;
}
export type HookSetNew = Partial<HookSetRow> & Pick<HookSetRow, 'id' | 'space_id' | 'source'>;

/** task.output_shares */
export interface OutputShareRow {
  id: string;
  space_id: string;
  output_id: string;
  expires_at: Date;
  ended_at: Date | null;
  created_at: Date;
  version: number;
}
export type OutputShareNew = Partial<OutputShareRow> & Pick<OutputShareRow, 'id' | 'space_id' | 'output_id' | 'expires_at'>;

/** task.outputs.kind (값 목록 CHECK) */
export const OUTPUT_KIND = ['document', 'slides', 'sheet', 'image', 'video', 'other'] as const;
export type OutputKind = (typeof OUTPUT_KIND)[number];
/** task.outputs */
export interface OutputRow {
  id: string;
  space_id: string;
  task_id: string | null;
  run_id: string | null;
  name: string;
  kind: OutputKind;
  mime: string;
  size_bytes: number;
  blob_hash: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
  purge_after: Date | null;
  card_id: string | null;
  shot: boolean;
}
export type OutputNew = Partial<OutputRow> & Pick<OutputRow, 'id' | 'space_id' | 'name' | 'kind' | 'mime' | 'size_bytes' | 'blob_hash'>;

/** task.plan_usage.tool (값 목록 CHECK) */
export const PLAN_USAGE_TOOL = ['claude', 'codex', 'gemini'] as const;
export type PlanUsageTool = (typeof PLAN_USAGE_TOOL)[number];
/** task.plan_usage.period (값 목록 CHECK) */
export const PLAN_USAGE_PERIOD = ['five_hour', 'seven_day'] as const;
export type PlanUsagePeriod = (typeof PLAN_USAGE_PERIOD)[number];
/** task.plan_usage.status (값 목록 CHECK) */
export const PLAN_USAGE_STATUS = ['allowed', 'allowed_warning', 'rejected'] as const;
export type PlanUsageStatus = (typeof PLAN_USAGE_STATUS)[number];
/** task.plan_usage */
export interface PlanUsageRow {
  space_id: string;
  tool: PlanUsageTool;
  period: PlanUsagePeriod;
  percent: number;
  resets_at: Date;
  status: PlanUsageStatus | null;
  seen_at: Date;
}
export type PlanUsageNew = Partial<PlanUsageRow> & Pick<PlanUsageRow, 'space_id' | 'tool' | 'period' | 'percent' | 'resets_at'>;

/** task.profile_notes.block (값 목록 CHECK) */
export const PROFILE_NOTE_BLOCK = ['me', 'company', 'work'] as const;
export type ProfileNoteBlock = (typeof PROFILE_NOTE_BLOCK)[number];
/** task.profile_notes.certainty (값 목록 CHECK) */
export const PROFILE_NOTE_CERTAINTY = ['stated', 'inferred'] as const;
export type ProfileNoteCertainty = (typeof PROFILE_NOTE_CERTAINTY)[number];
/** task.profile_notes.written_by (값 목록 CHECK) */
export const PROFILE_NOTE_WRITTEN_BY = ['owner', 'ai'] as const;
export type ProfileNoteWrittenBy = (typeof PROFILE_NOTE_WRITTEN_BY)[number];
/** task.profile_notes.ended_by (값 목록 CHECK) */
export const PROFILE_NOTE_ENDED_BY = ['owner', 'ai'] as const;
export type ProfileNoteEndedBy = (typeof PROFILE_NOTE_ENDED_BY)[number];
/** task.profile_notes */
export interface ProfileNoteRow {
  id: string;
  space_id: string;
  block: ProfileNoteBlock;
  body: string;
  certainty: ProfileNoteCertainty;
  written_by: ProfileNoteWrittenBy;
  source: string | null;
  approval_id: string | null;
  ended_at: Date | null;
  ended_by: ProfileNoteEndedBy | null;
  version: number;
  created_at: Date;
}
export type ProfileNoteNew = Partial<ProfileNoteRow> & Pick<ProfileNoteRow, 'id' | 'space_id' | 'block' | 'body' | 'certainty' | 'written_by'>;

/** task.projects.map_by (값 목록 CHECK) */
export const PROJECT_MAP_BY = ['owner', 'agent'] as const;
export type ProjectMapBy = (typeof PROJECT_MAP_BY)[number];
/** task.projects */
export interface ProjectRow {
  id: string;
  space_id: string;
  name: string;
  slug: string;
  description: string;
  repo_id: string | null;
  map: string;
  stack: readonly string[];
  commands: unknown;
  version: number;
  created_at: Date;
  updated_at: Date;
  archived_at: Date | null;
  map_by: ProjectMapBy | null;
  hosts: readonly string[];
  hosts_blocked: readonly string[];
}
export type ProjectNew = Partial<ProjectRow> & Pick<ProjectRow, 'id' | 'space_id' | 'name' | 'slug'>;

/** task.run_usage.method (값 목록 CHECK) */
export const RUN_USAGE_METHOD = ['subscription', 'api_key'] as const;
export type RunUsageMethod = (typeof RUN_USAGE_METHOD)[number];
/** task.run_usage */
export interface RunUsageRow {
  run_id: string;
  space_id: string;
  task_id: string;
  agent_id: string | null;
  tool: string;
  model: string | null;
  method: RunUsageMethod;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_micros: number | null;
  started_at: Date;
  updated_at: Date;
}
export type RunUsageNew = Partial<RunUsageRow> & Pick<RunUsageRow, 'run_id' | 'space_id' | 'task_id' | 'tool' | 'method' | 'started_at' | 'updated_at'>;

/** task.runners */
export interface RunnerRow {
  id: string;
  space_id: string;
  device_id: string;
  accepting: boolean;
  last_seen_at: Date;
  version: number;
  created_at: Date;
  sandbox: boolean;
  browser: boolean;
  concurrency: number | null;
  engines: readonly string[];
  hub_id: string | null;
}
export type RunnerNew = Partial<RunnerRow> & Pick<RunnerRow, 'id' | 'space_id' | 'device_id'>;

/** task.schedule_runs.outcome (값 목록 CHECK) */
export const SCHEDULE_RUN_OUTCOME = ['done', 'nothing', 'held', 'skipped', 'failed'] as const;
export type ScheduleRunOutcome = (typeof SCHEDULE_RUN_OUTCOME)[number];
/** task.schedule_runs */
export interface ScheduleRunRow {
  id: string;
  space_id: string;
  schedule_id: string;
  slot: Date;
  task_id: string | null;
  outcome: ScheduleRunOutcome;
  note: string;
  created_at: Date;
}
export type ScheduleRunNew = Partial<ScheduleRunRow> & Pick<ScheduleRunRow, 'id' | 'space_id' | 'schedule_id' | 'slot' | 'outcome' | 'created_at'>;

/** task.schedules.mode (값 목록 CHECK) */
export const SCHEDULE_MODE = ['daily', 'hourly', 'minutely', 'once'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODE)[number];
/** task.schedules.destination (값 목록 CHECK) */
export const SCHEDULE_DESTINATION = ['task', 'chat', 'page'] as const;
export type ScheduleDestination = (typeof SCHEDULE_DESTINATION)[number];
/** task.schedules.deliver (값 목록 CHECK) */
export const SCHEDULE_DELIVER = ['answer', 'file', 'html', 'app_code', 'blog', 'browser', 'code', 'setting'] as const;
export type ScheduleDeliver = (typeof SCHEDULE_DELIVER)[number];
/** task.schedules.trigger (값 목록 CHECK) */
export const SCHEDULE_TRIGGER = ['time', 'manual', 'after', 'arrive'] as const;
export type ScheduleTrigger = (typeof SCHEDULE_TRIGGER)[number];
/** task.schedules */
export interface ScheduleRow {
  id: string;
  space_id: string;
  title: string;
  agent_id: string | null;
  mode: ScheduleMode;
  at_minute: number | null;
  weekdays: readonly number[];
  every_hours: number | null;
  time_zone: string;
  instruction: string;
  daily_max: number;
  run_day: string | null;
  day_runs: number;
  enabled: boolean;
  next_run_at: Date | null;
  last_run_at: Date | null;
  version: number;
  created_at: Date;
  page_id: string | null;
  destination: ScheduleDestination;
  deliver: ScheduleDeliver | null;
  rules: string;
  trigger: ScheduleTrigger;
  after_id: string | null;
  chat_id: string | null;
  every_minutes: number | null;
  run_at: Date | null;
  project_id: string | null;
  late_from: Date | null;
  flow_id: string | null;
  target_hub_id: string | null;
  grace_minutes: number | null;
}
export type ScheduleNew = Partial<ScheduleRow> & Pick<ScheduleRow, 'id' | 'space_id' | 'title' | 'mode' | 'time_zone'>;

/** task.skill_drafts.action (값 목록 CHECK) */
export const SKILL_DRAFT_ACTION = ['write', 'retire'] as const;
export type SkillDraftAction = (typeof SKILL_DRAFT_ACTION)[number];
/** task.skill_drafts.status (값 목록 CHECK) */
export const SKILL_DRAFT_STATUS = ['open', 'piloting', 'adopted', 'dismissed'] as const;
export type SkillDraftStatus = (typeof SKILL_DRAFT_STATUS)[number];
/** task.skill_drafts */
export interface SkillDraftRow {
  id: string;
  space_id: string;
  task_id: string | null;
  agent_id: string | null;
  request_id: string;
  action: SkillDraftAction;
  name: string;
  roles: readonly string[];
  description: string;
  body: string | null;
  source_url: string | null;
  base_hash: string | null;
  note: string;
  status: SkillDraftStatus;
  revision: number | null;
  decided_at: Date | null;
  version: number;
  created_at: Date;
  updated_at: Date;
}
export type SkillDraftNew = Partial<SkillDraftRow> & Pick<SkillDraftRow, 'id' | 'space_id' | 'request_id' | 'action' | 'name' | 'description'>;

/** task.skill_lesson_marks.mark (값 목록 CHECK) */
export const SKILL_LESSON_MARK_MARK = ['helpful', 'harmful'] as const;
export type SkillLessonMarkMark = (typeof SKILL_LESSON_MARK_MARK)[number];
/** task.skill_lesson_marks */
export interface SkillLessonMarkRow {
  id: string;
  space_id: string;
  lesson_id: string;
  source: string;
  mark: SkillLessonMarkMark;
  task_id: string | null;
  created_at: Date;
}
export type SkillLessonMarkNew = Partial<SkillLessonMarkRow> & Pick<SkillLessonMarkRow, 'id' | 'space_id' | 'lesson_id' | 'source' | 'mark'>;

/** task.skill_lessons.status (값 목록 CHECK) */
export const SKILL_LESSON_STATUS = ['candidate', 'active', 'retired'] as const;
export type SkillLessonStatus = (typeof SKILL_LESSON_STATUS)[number];
/** task.skill_lessons.written_by (값 목록 CHECK) */
export const SKILL_LESSON_WRITTEN_BY = ['ai', 'owner'] as const;
export type SkillLessonWrittenBy = (typeof SKILL_LESSON_WRITTEN_BY)[number];
/** task.skill_lessons */
export interface SkillLessonRow {
  id: string;
  space_id: string;
  skill: string;
  seq: number;
  body: string;
  status: SkillLessonStatus;
  seen: number;
  helpful: number;
  harmful: number;
  source_task_id: string | null;
  written_by: SkillLessonWrittenBy;
  replaced_by: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  retired_at: Date | null;
}
export type SkillLessonNew = Partial<SkillLessonRow> & Pick<SkillLessonRow, 'id' | 'space_id' | 'skill' | 'seq' | 'body'>;

/** task.skill_revisions */
export interface SkillRevisionRow {
  id: string;
  skill_id: string;
  revision: number;
  files: unknown;
  hash: string;
  based_on: string | null;
  note: string;
  created_at: Date;
}
export type SkillRevisionNew = Partial<SkillRevisionRow> & Pick<SkillRevisionRow, 'id' | 'skill_id' | 'revision' | 'files' | 'hash'>;

/** task.skill_uses.source (값 목록 CHECK) */
export const SKILL_USE_SOURCE = ['repo', 'console'] as const;
export type SkillUseSource = (typeof SKILL_USE_SOURCE)[number];
/** task.skill_uses */
export interface SkillUseRow {
  id: string;
  space_id: string;
  task_id: string;
  agent_id: string;
  skill: string;
  source: SkillUseSource;
  revision: number | null;
  hash: string;
  created_at: Date;
}
export type SkillUseNew = Partial<SkillUseRow> & Pick<SkillUseRow, 'id' | 'space_id' | 'task_id' | 'agent_id' | 'skill' | 'source' | 'hash'>;

/** task.skills.pilot_phase (값 목록 CHECK) */
export const SKILL_PILOT_PHASE = ['trial', 'share'] as const;
export type SkillPilotPhase = (typeof SKILL_PILOT_PHASE)[number];
/** task.skills */
export interface SkillRow {
  id: string;
  space_id: string;
  name: string;
  active_revision: number | null;
  revisions: number;
  version: number;
  created_at: Date;
  updated_at: Date;
  retired_at: Date | null;
  pilot_revision: number | null;
  pilot_started_at: Date | null;
  pilot_draft_id: string | null;
  pilot_phase: SkillPilotPhase | null;
}
export type SkillNew = Partial<SkillRow> & Pick<SkillRow, 'id' | 'space_id' | 'name'>;

/** task.sources.kind (값 목록 CHECK) */
export const SOURCE_KIND = ['query', 'page'] as const;
export type SourceKind = (typeof SOURCE_KIND)[number];
/** task.sources.tier (값 목록 CHECK) */
export const SOURCE_TIER = ['official', 'primary', 'press', 'community', 'unknown'] as const;
export type SourceTier = (typeof SOURCE_TIER)[number];
/** task.sources */
export interface SourceRow {
  id: string;
  space_id: string;
  task_id: string;
  kind: SourceKind;
  via: string;
  url: string | null;
  asked: string | null;
  title: string | null;
  query: string | null;
  tier: SourceTier | null;
  created_at: Date;
}
export type SourceNew = Partial<SourceRow> & Pick<SourceRow, 'id' | 'space_id' | 'task_id' | 'kind' | 'via'>;

/** task.task_events.kind (값 목록 CHECK) */
export const TASK_EVENT_KIND = ['read', 'write', 'result', 'error'] as const;
export type TaskEventKind = (typeof TASK_EVENT_KIND)[number];
/** task.task_events */
export interface TaskEventRow {
  id: number;
  task_id: string;
  at: Date;
  kind: TaskEventKind;
  body: string;
  tokens: number;
}
export type TaskEventNew = Partial<TaskEventRow> & Pick<TaskEventRow, 'id' | 'task_id' | 'kind'>;

/** task.task_runs.skill_source (값 목록 CHECK) */
export const TASK_RUN_SKILL_SOURCE = ['repo', 'console'] as const;
export type TaskRunSkillSource = (typeof TASK_RUN_SKILL_SOURCE)[number];
/** task.task_runs.prompt_source (값 목록 CHECK) */
export const TASK_RUN_PROMPT_SOURCE = ['repo', 'console'] as const;
export type TaskRunPromptSource = (typeof TASK_RUN_PROMPT_SOURCE)[number];
/** task.task_runs */
export interface TaskRunRow {
  id: string;
  space_id: string;
  task_id: string;
  seq: number;
  runner_id: string;
  agent_id: string | null;
  agent_revision: number | null;
  skill: string | null;
  skill_source: TaskRunSkillSource | null;
  skill_revision: number | null;
  skill_hash: string | null;
  runner_build: string | null;
  cli_version: string | null;
  model: string | null;
  started_at: Date;
  prompt_source: TaskRunPromptSource | null;
  prompt_revision: number | null;
  prompt_hash: string | null;
  lineage: string | null;
  cli_session: string | null;
  resumed: boolean | null;
  work_from: string | null;
  work_to: string | null;
  hears: boolean;
}
export type TaskRunNew = Partial<TaskRunRow> & Pick<TaskRunRow, 'id' | 'space_id' | 'task_id' | 'seq' | 'runner_id'>;

/** task.tasks.status (값 목록 CHECK) */
export const TASK_STATUS = ['queued', 'running', 'waiting', 'done', 'failed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUS)[number];
/** task.tasks.wait_reason (값 목록 CHECK) */
export const TASK_WAIT_REASON = ['approval', 'subtasks', 'lead', 'paused', 'pick'] as const;
export type TaskWaitReason = (typeof TASK_WAIT_REASON)[number];
/** task.tasks */
export interface TaskRow {
  id: string;
  space_id: string;
  agent_id: string | null;
  kind: string;
  title: string;
  instruction: string;
  payload: unknown;
  result: unknown | null;
  target_kind: string | null;
  target_id: string | null;
  base_version: number | null;
  status: TaskStatus;
  priority: number;
  lease_until: Date | null;
  leased_by: string | null;
  attempts: number;
  request_id: string | null;
  version: number;
  created_at: Date;
  finished_at: Date | null;
  parent_id: string | null;
  depth: number;
  wait_reason: TaskWaitReason | null;
  rounds: number;
  wait_until: Date | null;
  deleted_at: Date | null;
  runs_on: string | null;
  owner_id: string | null;
}
export type TaskNew = Partial<TaskRow> & Pick<TaskRow, 'id' | 'space_id' | 'kind' | 'title'>;

/** task.todo_cards.state (값 목록 CHECK) */
export const TODO_CARD_STATE = ['open', 'started', 'dropped', 'done'] as const;
export type TodoCardState = (typeof TODO_CARD_STATE)[number];
/** task.todo_cards */
export interface TodoCardRow {
  id: string;
  space_id: string;
  chat_id: string;
  task_id: string;
  title: string;
  detail: string;
  sources: unknown;
  places: unknown;
  notes: unknown;
  hub_id: string | null;
  folder: string | null;
  state: TodoCardState;
  started_chat_id: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type TodoCardNew = Partial<TodoCardRow> & Pick<TodoCardRow, 'id' | 'space_id' | 'chat_id' | 'task_id' | 'title' | 'detail'>;

/** task.tool_catalog.transport (값 목록 CHECK) */
export const TOOL_CATALOG_TRANSPORT = ['streamable-http', 'sse'] as const;
export type ToolCatalogTransport = (typeof TOOL_CATALOG_TRANSPORT)[number];
/** task.tool_catalog */
export interface ToolCatalogRow {
  name: string;
  title: string;
  description: string;
  url: string;
  transport: ToolCatalogTransport;
  headers: readonly string[];
  publisher: string;
  domain: string | null;
  seen_at: Date;
}
export type ToolCatalogNew = Partial<ToolCatalogRow> & Pick<ToolCatalogRow, 'name' | 'title' | 'description' | 'url' | 'transport' | 'publisher' | 'seen_at'>;

/** task.tool_catalog_syncs */
export interface ToolCatalogSyncRow {
  id: string;
  next_at: Date;
  started_at: Date | null;
  since: Date | null;
  cursor: string | null;
  synced_at: Date | null;
  full_at: Date | null;
  error: string | null;
  version: number;
}
export type ToolCatalogSyncNew = Partial<ToolCatalogSyncRow> & Pick<ToolCatalogSyncRow, 'id' | 'next_at'>;

/** task.verdicts.kind (값 목록 CHECK) */
export const VERDICT_KIND = ['review', 'inspect'] as const;
export type VerdictKind = (typeof VERDICT_KIND)[number];
/** task.verdicts.verdict (값 목록 CHECK) */
export const VERDICT_VERDICT = ['pass', 'fix', 'reject', 'unknown'] as const;
export type VerdictVerdict = (typeof VERDICT_VERDICT)[number];
/** task.verdicts */
export interface VerdictRow {
  id: string;
  space_id: string;
  task_id: string;
  agent_id: string;
  kind: VerdictKind;
  target: string;
  round: number;
  verdict: VerdictVerdict;
  score: number | null;
  low: number | null;
  created_at: Date;
}
export type VerdictNew = Partial<VerdictRow> & Pick<VerdictRow, 'id' | 'space_id' | 'task_id' | 'agent_id' | 'kind' | 'target' | 'round' | 'verdict'>;
