// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** hub.app_feature_revisions.by (값 목록 CHECK) */
export const APP_FEATURE_REVISION_BY = ['moda', 'human'] as const;
export type AppFeatureRevisionBy = (typeof APP_FEATURE_REVISION_BY)[number];
/** hub.app_feature_revisions */
export interface AppFeatureRevisionRow {
  feature_id: string;
  revision: number;
  use_when: string;
  steps: readonly string[];
  done_when: string;
  by: AppFeatureRevisionBy;
  note: string;
  from_script_id: string | null;
  created_at: Date;
}
export type AppFeatureRevisionNew = Partial<AppFeatureRevisionRow> & Pick<AppFeatureRevisionRow, 'feature_id' | 'revision' | 'use_when' | 'steps' | 'done_when' | 'by'>;

/** hub.app_features.os (값 목록 CHECK) */
export const APP_FEATURE_OS = ['windows', 'macos', 'linux', ''] as const;
export type AppFeatureOs = (typeof APP_FEATURE_OS)[number];
/** hub.app_features */
export interface AppFeatureRow {
  id: string;
  space_id: string;
  os: AppFeatureOs;
  app: string;
  site: string;
  name: string;
  revision: number;
  disabled: boolean;
  pinned: boolean;
  uses: number;
  fails: number;
  recent: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type AppFeatureNew = Partial<AppFeatureRow> & Pick<AppFeatureRow, 'id' | 'space_id' | 'os' | 'name'>;

/** hub.app_note_queue.os (값 목록 CHECK) */
export const APP_NOTE_QUEUE_OS = ['windows', 'macos', 'linux', ''] as const;
export type AppNoteQueueOs = (typeof APP_NOTE_QUEUE_OS)[number];
/** hub.app_note_queue.kind (값 목록 CHECK) */
export const APP_NOTE_QUEUE_KIND = ['recovered', 'broken', 'new', 'used', 'failed'] as const;
export type AppNoteQueueKind = (typeof APP_NOTE_QUEUE_KIND)[number];
/** hub.app_note_queue.state (값 목록 CHECK) */
export const APP_NOTE_QUEUE_STATE = ['queued', 'working', 'done', 'skipped'] as const;
export type AppNoteQueueState = (typeof APP_NOTE_QUEUE_STATE)[number];
/** hub.app_note_queue */
export interface AppNoteQueueRow {
  id: string;
  space_id: string;
  hub_id: string;
  script_id: string;
  os: AppNoteQueueOs;
  app: string;
  site: string;
  kind: AppNoteQueueKind;
  note_revision: number | null;
  turns: number;
  ms: number;
  trail: unknown;
  state: AppNoteQueueState;
  taken_at: Date | null;
  result_revision: number | null;
  result_note: string;
  created_at: Date;
  settled_at: Date | null;
  version: number;
  feature: string;
  feature_revision: number | null;
}
export type AppNoteQueueNew = Partial<AppNoteQueueRow> & Pick<AppNoteQueueRow, 'id' | 'space_id' | 'hub_id' | 'script_id' | 'os' | 'kind' | 'turns' | 'ms' | 'state'>;

/** hub.app_note_revisions.by (값 목록 CHECK) */
export const APP_NOTE_REVISION_BY = ['moda', 'human'] as const;
export type AppNoteRevisionBy = (typeof APP_NOTE_REVISION_BY)[number];
/** hub.app_note_revisions */
export interface AppNoteRevisionRow {
  note_id: string;
  revision: number;
  lines: readonly string[];
  by: AppNoteRevisionBy;
  note: string;
  created_at: Date;
}
export type AppNoteRevisionNew = Partial<AppNoteRevisionRow> & Pick<AppNoteRevisionRow, 'note_id' | 'revision' | 'lines' | 'by'>;

/** hub.app_notes.os (값 목록 CHECK) */
export const APP_NOTE_OS = ['windows', 'macos', 'linux', ''] as const;
export type AppNoteOs = (typeof APP_NOTE_OS)[number];
/** hub.app_notes */
export interface AppNoteRow {
  id: string;
  space_id: string;
  os: AppNoteOs;
  app: string;
  site: string;
  revision: number;
  disabled: boolean;
  pinned: boolean;
  uses: number;
  fails: number;
  recent: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type AppNoteNew = Partial<AppNoteRow> & Pick<AppNoteRow, 'id' | 'space_id' | 'os'>;

/** hub.check_commands */
export interface CheckCommandRow {
  id: string;
  space_id: string;
  hub_id: string;
  source: string;
  prepare: string;
  test: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type CheckCommandNew = Partial<CheckCommandRow> & Pick<CheckCommandRow, 'id' | 'space_id' | 'hub_id' | 'source'>;

/** hub.checks.state (값 목록 CHECK) */
export const CHECK_STATE = ['waiting', 'preparing', 'testing', 'passed', 'failed', 'broken', 'stopped'] as const;
export type CheckState = (typeof CHECK_STATE)[number];
/** hub.checks */
export interface CheckRow {
  id: string;
  space_id: string;
  hub_id: string;
  workspace_id: string;
  batch_id: string;
  baseline: boolean;
  prepare: string;
  test: string;
  state: CheckState;
  commit: string | null;
  exit_code: number | null;
  ms: number | null;
  tail: string;
  test_files: number;
  error: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type CheckNew = Partial<CheckRow> & Pick<CheckRow, 'id' | 'space_id' | 'hub_id' | 'workspace_id' | 'batch_id' | 'test'>;

/** hub.command_feedback.kind (값 목록 CHECK) */
export const COMMAND_FEEDBACK_KIND = ['used', 'failed', 'recovered', 'new_success'] as const;
export type CommandFeedbackKind = (typeof COMMAND_FEEDBACK_KIND)[number];
/** hub.command_feedback.state (값 목록 CHECK) */
export const COMMAND_FEEDBACK_STATE = ['queued', 'working', 'done', 'skipped'] as const;
export type CommandFeedbackState = (typeof COMMAND_FEEDBACK_STATE)[number];
/** hub.command_feedback */
export interface CommandFeedbackRow {
  id: string;
  space_id: string;
  hub_id: string;
  script_id: string;
  kind: CommandFeedbackKind;
  command_id: string | null;
  command_revision: number | null;
  state: CommandFeedbackState;
  taken_at: Date | null;
  result_command_id: string | null;
  result_revision: number | null;
  result_note: string;
  created_at: Date;
  settled_at: Date | null;
  version: number;
}
export type CommandFeedbackNew = Partial<CommandFeedbackRow> & Pick<CommandFeedbackRow, 'id' | 'space_id' | 'hub_id' | 'script_id' | 'kind' | 'state'>;

/** hub.command_revisions.by (값 목록 CHECK) */
export const COMMAND_REVISION_BY = ['seed', 'moda', 'human'] as const;
export type CommandRevisionBy = (typeof COMMAND_REVISION_BY)[number];
/** hub.command_revisions */
export interface CommandRevisionRow {
  command_id: string;
  revision: number;
  template: unknown;
  from_script_id: string | null;
  by: CommandRevisionBy;
  note: string;
  created_at: Date;
}
export type CommandRevisionNew = Partial<CommandRevisionRow> & Pick<CommandRevisionRow, 'command_id' | 'revision' | 'template' | 'by'>;

/** hub.commands.hands (값 목록 CHECK) */
export const COMMAND_HAND = ['browser', 'files', 'shell', 'desktop'] as const;
export type CommandHand = (typeof COMMAND_HAND)[number];
/** hub.commands.systems (값 목록 CHECK) */
export const COMMAND_SYSTEM = ['windows', 'macos', 'linux'] as const;
export type CommandSystem = (typeof COMMAND_SYSTEM)[number];
/** hub.commands.created_by (값 목록 CHECK) */
export const COMMAND_CREATED_BY = ['seed', 'moda', 'human'] as const;
export type CommandCreatedBy = (typeof COMMAND_CREATED_BY)[number];
/** hub.commands */
export interface CommandRow {
  id: string;
  space_id: string;
  name: string;
  summary: string;
  params: unknown;
  hands: readonly CommandHand[];
  systems: readonly CommandSystem[];
  revision: number;
  disabled: boolean;
  pinned: boolean;
  created_by: CommandCreatedBy;
  uses: number;
  fails: number;
  recent: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type CommandNew = Partial<CommandRow> & Pick<CommandRow, 'id' | 'space_id' | 'name' | 'summary' | 'hands' | 'created_by'>;

/** hub.grants.hand (값 목록 CHECK) */
export const GRANT_HAND = ['browser', 'files', 'shell', 'desktop'] as const;
export type GrantHand = (typeof GRANT_HAND)[number];
/** hub.grants.mode (값 목록 CHECK) */
export const GRANT_MODE = ['read', 'write'] as const;
export type GrantMode = (typeof GRANT_MODE)[number];
/** hub.grants */
export interface GrantRow {
  id: string;
  space_id: string;
  hub_id: string;
  hand: GrantHand;
  target: string;
  mode: GrantMode;
  created_at: Date;
  revoked_at: Date | null;
  local_off_at: Date | null;
  version: number;
  confirmed_at: Date | null;
}
export type GrantNew = Partial<GrantRow> & Pick<GrantRow, 'id' | 'space_id' | 'hub_id' | 'hand' | 'mode'>;

/** hub.hubs.os (값 목록 CHECK) */
export const HUB_OS = ['windows', 'macos', 'linux'] as const;
export type HubOs = (typeof HUB_OS)[number];
/** hub.hubs.hands (값 목록 CHECK) */
export const HUB_HAND = ['browser', 'files', 'shell', 'desktop'] as const;
export type HubHand = (typeof HUB_HAND)[number];
/** hub.hubs */
export interface HubRow {
  id: string;
  space_id: string;
  device_id: string;
  name: string;
  os: HubOs;
  arch: string;
  app_version: string;
  hands: readonly HubHand[];
  l2_ready: boolean;
  l2_model: string | null;
  last_seen_at: Date | null;
  paused: boolean;
  version: number;
  created_at: Date;
  updated_at: Date;
  procs: unknown;
  owner_id: string | null;
  parts: boolean | null;
  confirms: boolean | null;
}
export type HubNew = Partial<HubRow> & Pick<HubRow, 'id' | 'space_id' | 'device_id' | 'name' | 'os' | 'arch' | 'app_version'>;

/** hub.page_shots.side (값 목록 CHECK) */
export const PAGE_SHOT_SIDE = ['before', 'after'] as const;
export type PageShotSide = (typeof PAGE_SHOT_SIDE)[number];
/** hub.page_shots */
export interface PageShotRow {
  id: string;
  space_id: string;
  hub_id: string;
  script_id: string;
  chat_id: string;
  side: PageShotSide;
  path: string;
  width: number;
  height: number;
  wide: number;
  status: number | null;
  errors: number;
  blocked: number;
  more: boolean;
  note: string | null;
  mime: string;
  blob_hash: string;
  created_at: Date;
  expires_at: Date;
  version: number;
  rival_id: string | null;
}
export type PageShotNew = Partial<PageShotRow> & Pick<PageShotRow, 'id' | 'space_id' | 'hub_id' | 'script_id' | 'chat_id' | 'side' | 'path' | 'width' | 'height' | 'wide' | 'errors' | 'blocked' | 'more' | 'mime' | 'blob_hash' | 'expires_at'>;

/** hub.pushes.state (값 목록 CHECK) */
export const PUSH_STATE = ['open', 'pushed', 'held', 'refused'] as const;
export type PushState = (typeof PUSH_STATE)[number];
/** hub.pushes */
export interface PushRow {
  id: string;
  space_id: string;
  hub_id: string;
  request_id: string;
  dir: string;
  repo: string;
  branch: string;
  from_sha: string;
  state: PushState;
  head: string | null;
  reason: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  start_sha: string | null;
  to_sha: string | null;
}
export type PushNew = Partial<PushRow> & Pick<PushRow, 'id' | 'space_id' | 'hub_id' | 'request_id' | 'dir' | 'repo' | 'branch' | 'from_sha'>;

/** hub.reply_watches.state (값 목록 CHECK) */
export const REPLY_WATCH_STATE = ['watching', 'paused', 'heard', 'drafted', 'sending', 'stopped'] as const;
export type ReplyWatchState = (typeof REPLY_WATCH_STATE)[number];
/** hub.reply_watches */
export interface ReplyWatchRow {
  id: string;
  space_id: string;
  hub_id: string;
  chat_id: string;
  task_id: string;
  app: string;
  partner: string;
  state: ReplyWatchState;
  reason: string | null;
  turn: number;
  replies: number;
  replies_max: number;
  until: Date;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type ReplyWatchNew = Partial<ReplyWatchRow> & Pick<ReplyWatchRow, 'id' | 'space_id' | 'hub_id' | 'chat_id' | 'task_id' | 'app' | 'partner' | 'state' | 'replies_max' | 'until'>;

/** hub.script_events.kind (값 목록 CHECK) */
export const SCRIPT_EVENT_KIND = ['step.start', 'step.done', 'step.fail', 'l2.turn', 'escalate', 'reply', 'stop', 'script.end', 'queued', 'confirm.wait', 'confirm.done'] as const;
export type ScriptEventKind = (typeof SCRIPT_EVENT_KIND)[number];
/** hub.script_events */
export interface ScriptEventRow {
  script_id: string;
  seq: number;
  kind: ScriptEventKind;
  data: unknown;
  at: Date;
}
export type ScriptEventNew = Partial<ScriptEventRow> & Pick<ScriptEventRow, 'script_id' | 'seq' | 'kind'>;

/** hub.scripts.status (값 목록 CHECK) */
export const SCRIPT_STATUS = ['sent', 'running', 'escalated', 'done', 'failed', 'stopped'] as const;
export type ScriptStatus = (typeof SCRIPT_STATUS)[number];
/** hub.scripts.origin (값 목록 CHECK) */
export const SCRIPT_ORIGIN = ['server', 'local'] as const;
export type ScriptOrigin = (typeof SCRIPT_ORIGIN)[number];
/** hub.scripts */
export interface ScriptRow {
  id: string;
  space_id: string;
  hub_id: string;
  task_id: string | null;
  request_id: string;
  goal: string;
  script: unknown;
  dry_run: boolean;
  status: ScriptStatus;
  result_summary: string | null;
  escalation: unknown | null;
  l2_turns: number;
  l2_ms: number;
  created_at: Date;
  started_at: Date | null;
  ended_at: Date | null;
  version: number;
  waiting: unknown | null;
  command_name: string | null;
  command_revision: number | null;
  origin: ScriptOrigin;
  guest: boolean;
  asked_by: string | null;
}
export type ScriptNew = Partial<ScriptRow> & Pick<ScriptRow, 'id' | 'space_id' | 'hub_id' | 'request_id' | 'goal' | 'script'>;

/** hub.share_requests.hand (값 목록 CHECK) */
export const SHARE_REQUEST_HAND = ['files', 'shell', 'desktop'] as const;
export type ShareRequestHand = (typeof SHARE_REQUEST_HAND)[number];
/** hub.share_requests.mode (값 목록 CHECK) */
export const SHARE_REQUEST_MODE = ['read', 'write'] as const;
export type ShareRequestMode = (typeof SHARE_REQUEST_MODE)[number];
/** hub.share_requests.term (값 목록 CHECK) */
export const SHARE_REQUEST_TERM = ['hour', 'today', 'open'] as const;
export type ShareRequestTerm = (typeof SHARE_REQUEST_TERM)[number];
/** hub.share_requests.status (값 목록 CHECK) */
export const SHARE_REQUEST_STATUS = ['draft', 'asked', 'allowed', 'denied', 'closed'] as const;
export type ShareRequestStatus = (typeof SHARE_REQUEST_STATUS)[number];
/** hub.share_requests */
export interface ShareRequestRow {
  id: string;
  space_id: string;
  hub_id: string;
  person_id: string | null;
  chat_id: string | null;
  hand: ShareRequestHand;
  target: string;
  mode: ShareRequestMode;
  term: ShareRequestTerm;
  reason: string;
  status: ShareRequestStatus;
  created_at: Date;
  answered_at: Date | null;
  version: number;
}
export type ShareRequestNew = Partial<ShareRequestRow> & Pick<ShareRequestRow, 'id' | 'space_id' | 'hub_id' | 'hand' | 'target' | 'mode' | 'term' | 'reason' | 'status'>;

/** hub.shares.hand (값 목록 CHECK) */
export const SHARE_HAND = ['files', 'shell', 'desktop'] as const;
export type ShareHand = (typeof SHARE_HAND)[number];
/** hub.shares.mode (값 목록 CHECK) */
export const SHARE_MODE = ['read', 'write'] as const;
export type ShareMode = (typeof SHARE_MODE)[number];
/** hub.shares */
export interface ShareRow {
  id: string;
  space_id: string;
  hub_id: string;
  person_id: string | null;
  hand: ShareHand;
  target: string;
  mode: ShareMode;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
  version: number;
}
export type ShareNew = Partial<ShareRow> & Pick<ShareRow, 'id' | 'space_id' | 'hub_id' | 'hand' | 'target' | 'mode'>;

/** hub.site_apis */
export interface SiteApiRow {
  id: string;
  space_id: string;
  hub_id: string;
  site: string;
  name: string;
  what: string;
  plan: unknown;
  created_at: Date;
  updated_at: Date;
  removed_at: Date | null;
  version: number;
}
export type SiteApiNew = Partial<SiteApiRow> & Pick<SiteApiRow, 'id' | 'space_id' | 'hub_id' | 'site' | 'name' | 'what' | 'plan'>;

/** hub.site_flows.state (값 목록 CHECK) */
export const SITE_FLOW_STATE = ['watching', 'paused', 'off', 'stopped'] as const;
export type SiteFlowState = (typeof SITE_FLOW_STATE)[number];
/** hub.site_flows */
export interface SiteFlowRow {
  id: string;
  space_id: string;
  hub_id: string;
  chat_id: string;
  site: string;
  name: string;
  api: string;
  key: string;
  every_minutes: number;
  is_on: boolean;
  state: SiteFlowState;
  reason: string | null;
  told: boolean;
  removed_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type SiteFlowNew = Partial<SiteFlowRow> & Pick<SiteFlowRow, 'id' | 'space_id' | 'hub_id' | 'chat_id' | 'site' | 'name' | 'api' | 'key' | 'every_minutes'>;

/** hub.sites */
export interface SiteRow {
  id: string;
  space_id: string;
  hub_id: string;
  name: string;
  url: string;
  site: string;
  created_at: Date;
  removed_at: Date | null;
  version: number;
}
export type SiteNew = Partial<SiteRow> & Pick<SiteRow, 'id' | 'space_id' | 'hub_id' | 'name' | 'url' | 'site'>;

/** hub.transfers.direction (값 목록 CHECK) */
export const TRANSFER_DIRECTION = ['up', 'down'] as const;
export type TransferDirection = (typeof TRANSFER_DIRECTION)[number];
/** hub.transfers */
export interface TransferRow {
  id: string;
  space_id: string;
  hub_id: string;
  script_id: string | null;
  direction: TransferDirection;
  name: string;
  mime: string;
  size_bytes: number;
  blob_hash: string;
  request_id: string | null;
  created_at: Date;
  expires_at: Date;
  version: number;
}
export type TransferNew = Partial<TransferRow> & Pick<TransferRow, 'id' | 'space_id' | 'hub_id' | 'direction' | 'name' | 'mime' | 'size_bytes' | 'blob_hash' | 'expires_at'>;

/** hub.workspaces.state (값 목록 CHECK) */
export const WORKSPACE_STATE = ['making', 'ready', 'failed', 'removing', 'removed'] as const;
export type WorkspaceState = (typeof WORKSPACE_STATE)[number];
/** hub.workspaces.merge (값 목록 CHECK) */
export const WORKSPACE_MERGE = ['waiting', 'checking', 'merged', 'conflict', 'none', 'left', 'failed', 'closing', 'passed'] as const;
export type WorkspaceMerge = (typeof WORKSPACE_MERGE)[number];
/** hub.workspaces */
export interface WorkspaceRow {
  id: string;
  space_id: string;
  hub_id: string;
  chat_id: string;
  source: string;
  from_ref: string | null;
  branch: string;
  path: string | null;
  base: string | null;
  state: WorkspaceState;
  error: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  task_id: string | null;
  parent_id: string | null;
  merge: WorkspaceMerge | null;
  merge_files: readonly string[];
  from_remote: boolean;
  repo: string | null;
}
export type WorkspaceNew = Partial<WorkspaceRow> & Pick<WorkspaceRow, 'id' | 'space_id' | 'hub_id' | 'chat_id' | 'source' | 'branch' | 'state' | 'created_at' | 'updated_at'>;
