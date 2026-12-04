// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** community.account_sessions */
export interface AccountSessionRow {
  id: string;
  token_hash: string;
  created_at: Date;
  expires_at: Date;
  last_seen_at: Date | null;
  ended_at: Date | null;
  account_id: string;
  app_id: string | null;
}
export type AccountSessionNew = Partial<AccountSessionRow> & Pick<AccountSessionRow, 'id' | 'token_hash' | 'expires_at' | 'account_id'>;

/** community.accounts */
export interface AccountRow {
  id: string;
  space_id: string;
  login_id: string | null;
  email: string | null;
  password_hash: string;
  password_changed_at: Date;
  age_confirmed_at: Date;
  terms_version: number | null;
  privacy_version: number | null;
  suspended_until: Date | null;
  joined_at: Date;
  last_seen_at: Date | null;
  left_at: Date | null;
  version: number;
  news_agreed_at: Date | null;
}
export type AccountNew = Partial<AccountRow> & Pick<AccountRow, 'id' | 'space_id' | 'password_hash' | 'password_changed_at' | 'age_confirmed_at'>;

/** community.app_files.mime (값 목록 CHECK) */
export const APP_FILE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export type AppFileMime = (typeof APP_FILE_MIME)[number];
/** community.app_files.by_kind (값 목록 CHECK) */
export const APP_FILE_BY_KIND = ['owner', 'member', 'agent', 'restore'] as const;
export type AppFileByKind = (typeof APP_FILE_BY_KIND)[number];
/** community.app_files */
export interface AppFileRow {
  id: string;
  space_id: string;
  app_id: string;
  blob_hash: string;
  mime: AppFileMime;
  size: number;
  by_kind: AppFileByKind;
  member_id: string | null;
  created_at: Date;
}
export type AppFileNew = Partial<AppFileRow> & Pick<AppFileRow, 'id' | 'space_id' | 'app_id' | 'blob_hash' | 'mime' | 'size' | 'by_kind'>;

/** community.app_function_calls.trigger (값 목록 CHECK) */
export const APP_FUNCTION_CALL_TRIGGER = ['call', 'schedule', 'event', 'webhook', 'admin'] as const;
export type AppFunctionCallTrigger = (typeof APP_FUNCTION_CALL_TRIGGER)[number];
/** community.app_function_calls.result (값 목록 CHECK) */
export const APP_FUNCTION_CALL_RESULT = ['ok', 'error', 'timeout', 'oom', 'refused'] as const;
export type AppFunctionCallResult = (typeof APP_FUNCTION_CALL_RESULT)[number];
/** community.app_function_calls */
export interface AppFunctionCallRow {
  id: string;
  space_id: string;
  app_id: string;
  fn: string;
  trigger: AppFunctionCallTrigger;
  seq: number;
  result: AppFunctionCallResult;
  started_at: Date;
  ms: number;
  log: string;
  error: string | null;
  created_at: Date;
}
export type AppFunctionCallNew = Partial<AppFunctionCallRow> & Pick<AppFunctionCallRow, 'id' | 'space_id' | 'app_id' | 'fn' | 'trigger' | 'seq' | 'result' | 'started_at' | 'ms'>;

/** community.app_functions */
export interface AppFunctionRow {
  id: string;
  space_id: string;
  app_id: string;
  applied_seq: number;
  functions: unknown;
  outbound: readonly string[];
  secrets: readonly string[];
  code: unknown;
  due: unknown;
  next_due_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  modules: readonly string[];
  shown_order: number | null;
}
export type AppFunctionNew = Partial<AppFunctionRow> & Pick<AppFunctionRow, 'id' | 'space_id' | 'app_id' | 'applied_seq'>;

/** community.app_row_tasks */
export interface AppRowTaskRow {
  row_id: string;
  space_id: string;
  app_id: string;
  table_name: string;
  task_id: string;
  created_at: Date;
}
export type AppRowTaskNew = Partial<AppRowTaskRow> & Pick<AppRowTaskRow, 'row_id' | 'space_id' | 'app_id' | 'table_name' | 'task_id'>;

/** community.app_secrets */
export interface AppSecretRow {
  id: string;
  space_id: string;
  app_id: string;
  name: string;
  ciphertext: Buffer;
  nonce: Buffer;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type AppSecretNew = Partial<AppSecretRow> & Pick<AppSecretRow, 'id' | 'space_id' | 'app_id' | 'name' | 'ciphertext' | 'nonce'>;

/** community.app_table_marks */
export interface AppTableMarkRow {
  id: string;
  space_id: string;
  app_id: string;
  shown_order: number;
  updated_at: Date;
  version: number;
}
export type AppTableMarkNew = Partial<AppTableMarkRow> & Pick<AppTableMarkRow, 'id' | 'space_id' | 'app_id' | 'shown_order'>;

/** community.app_tables.read_rule (값 목록 CHECK) */
export const APP_TABLE_READ_RULE = ['anyone', 'member', 'owner', 'admin'] as const;
export type AppTableReadRule = (typeof APP_TABLE_READ_RULE)[number];
/** community.app_tables.write_rule (값 목록 CHECK) */
export const APP_TABLE_WRITE_RULE = ['member', 'owner', 'admin'] as const;
export type AppTableWriteRule = (typeof APP_TABLE_WRITE_RULE)[number];
/** community.app_tables */
export interface AppTableRow {
  id: string;
  app_id: string;
  name: string;
  columns: unknown;
  read_rule: AppTableReadRule;
  write_rule: AppTableWriteRule;
  open: boolean;
  applied_seq: number;
  created_at: Date;
  updated_at: Date;
  version: number;
  space_id: string;
  publish: boolean;
  history: boolean;
  feed: unknown | null;
}
export type AppTableNew = Partial<AppTableRow> & Pick<AppTableRow, 'id' | 'app_id' | 'name' | 'columns' | 'read_rule' | 'write_rule' | 'applied_seq' | 'space_id'>;

/** community.comments.state (값 목록 CHECK) */
export const COMMENT_STATE = ['shown', 'hidden', 'removed', 'deleted'] as const;
export type CommentState = (typeof COMMENT_STATE)[number];
/** community.comments.hidden_by (값 목록 CHECK) */
export const COMMENT_HIDDEN_BY = ['reports', 'owner'] as const;
export type CommentHiddenBy = (typeof COMMENT_HIDDEN_BY)[number];
/** community.comments */
export interface CommentRow {
  id: string;
  topic_id: string;
  app_id: string;
  member_id: string;
  body: string;
  body_key: string;
  state: CommentState;
  request_id: string;
  created_at: Date;
  version: number;
  hidden_by: CommentHiddenBy | null;
  decided_at: Date | null;
}
export type CommentNew = Partial<CommentRow> & Pick<CommentRow, 'id' | 'topic_id' | 'app_id' | 'member_id' | 'body' | 'body_key' | 'request_id'>;

/** community.decisions.action (값 목록 CHECK) */
export const DECISION_ACTION = ['hide', 'show', 'remove', 'block', 'unblock', 'reset_password'] as const;
export type DecisionAction = (typeof DECISION_ACTION)[number];
/** community.decisions.by_kind (값 목록 CHECK) */
export const DECISION_BY_KIND = ['system', 'owner', 'approved'] as const;
export type DecisionByKind = (typeof DECISION_BY_KIND)[number];
/** community.decisions */
export interface DecisionRow {
  id: string;
  app_id: string;
  topic_id: string | null;
  comment_id: string | null;
  member_id: string | null;
  action: DecisionAction;
  by_kind: DecisionByKind;
  by_id: string | null;
  note: string | null;
  created_at: Date;
}
export type DecisionNew = Partial<DecisionRow> & Pick<DecisionRow, 'id' | 'app_id' | 'action' | 'by_kind'>;

/** community.members */
export interface MemberRow {
  id: string;
  app_id: string;
  nickname: string;
  nickname_key: string;
  age_confirmed_at: Date;
  blocked_until: Date | null;
  block_note: string | null;
  joined_at: Date;
  renamed_at: Date | null;
  last_seen_at: Date | null;
  version: number;
  terms_version: number | null;
  privacy_version: number | null;
  left_at: Date | null;
  account_id: string | null;
  notify_mail_at: Date | null;
  news_mail_at: Date | null;
}
export type MemberNew = Partial<MemberRow> & Pick<MemberRow, 'id' | 'app_id' | 'nickname' | 'nickname_key' | 'age_confirmed_at'>;

/** community.reports.reason (값 목록 CHECK) */
export const REPORT_REASON = ['spam', 'abuse', 'illegal', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASON)[number];
/** community.reports.state (값 목록 CHECK) */
export const REPORT_STATE = ['open', 'accepted', 'dismissed'] as const;
export type ReportState = (typeof REPORT_STATE)[number];
/** community.reports */
export interface ReportRow {
  id: string;
  app_id: string;
  topic_id: string | null;
  comment_id: string | null;
  member_id: string;
  reason: ReportReason;
  note: string | null;
  state: ReportState;
  created_at: Date;
  closed_at: Date | null;
  version: number;
}
export type ReportNew = Partial<ReportRow> & Pick<ReportRow, 'id' | 'app_id' | 'member_id' | 'reason'>;

/** community.terms.kind (값 목록 CHECK) */
export const TERM_KIND = ['terms', 'privacy'] as const;
export type TermKind = (typeof TERM_KIND)[number];
/** community.terms.by_kind (값 목록 CHECK) */
export const TERM_BY_KIND = ['owner', 'approved'] as const;
export type TermByKind = (typeof TERM_BY_KIND)[number];
/** community.terms */
export interface TermRow {
  id: string;
  app_id: string | null;
  kind: TermKind;
  version: number;
  body: string;
  by_kind: TermByKind;
  by_id: string | null;
  created_at: Date;
  space_id: string | null;
}
export type TermNew = Partial<TermRow> & Pick<TermRow, 'id' | 'kind' | 'version' | 'body' | 'by_kind'>;

/** community.topic_revisions */
export interface TopicRevisionRow {
  id: string;
  topic_id: string;
  seq: number;
  title: string;
  body: string;
  created_at: Date;
}
export type TopicRevisionNew = Partial<TopicRevisionRow> & Pick<TopicRevisionRow, 'id' | 'topic_id' | 'seq' | 'title' | 'body'>;

/** community.topics.state (값 목록 CHECK) */
export const TOPIC_STATE = ['shown', 'hidden', 'removed', 'deleted'] as const;
export type TopicState = (typeof TOPIC_STATE)[number];
/** community.topics.hidden_by (값 목록 CHECK) */
export const TOPIC_HIDDEN_BY = ['reports', 'owner'] as const;
export type TopicHiddenBy = (typeof TOPIC_HIDDEN_BY)[number];
/** community.topics */
export interface TopicRow {
  id: string;
  app_id: string;
  member_id: string;
  title: string;
  body: string;
  body_key: string;
  state: TopicState;
  revisions: number;
  request_id: string;
  created_at: Date;
  edited_at: Date | null;
  version: number;
  hidden_by: TopicHiddenBy | null;
  decided_at: Date | null;
}
export type TopicNew = Partial<TopicRow> & Pick<TopicRow, 'id' | 'app_id' | 'member_id' | 'title' | 'body' | 'body_key' | 'request_id'>;
