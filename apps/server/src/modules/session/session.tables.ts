// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** session.left_reads.state (값 목록 CHECK) */
export const LEFT_READ_STATE = ['taken', 'done'] as const;
export type LeftReadState = (typeof LEFT_READ_STATE)[number];
/** session.left_reads */
export interface LeftReadRow {
  id: string;
  space_id: string;
  to_n: number;
  state: LeftReadState;
  given: unknown | null;
  tries: number;
  asked_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type LeftReadNew = Partial<LeftReadRow> & Pick<LeftReadRow, 'id' | 'space_id' | 'to_n' | 'state' | 'created_at' | 'updated_at'>;

/** session.lines.role (값 목록 CHECK) */
export const LINE_ROLE = ['user', 'assistant', 'tool', 'summary', 'signal'] as const;
export type LineRole = (typeof LINE_ROLE)[number];
/** session.lines.kind (값 목록 CHECK) */
export const LINE_KIND = ['say', 'tool', 'summary', 'tool_error', 'denied', 'hook_block', 'hook_note', 'interrupted', 'compact', 'files_changed', 'api_error'] as const;
export type LineKind = (typeof LINE_KIND)[number];
/** session.lines */
export interface LineRow {
  session_id: string;
  seq: number;
  role: LineRole;
  kind: LineKind;
  tool_name: string | null;
  text: string;
  cut: boolean;
  at: Date | null;
  source_ref: string;
}
export type LineNew = Partial<LineRow> & Pick<LineRow, 'session_id' | 'seq' | 'role' | 'kind' | 'text' | 'source_ref'>;

/** session.note_reads.state (값 목록 CHECK) */
export const NOTE_READ_STATE = ['taken', 'done'] as const;
export type NoteReadState = (typeof NOTE_READ_STATE)[number];
/** session.note_reads */
export interface NoteReadRow {
  id: string;
  space_id: string;
  to_n: number;
  state: NoteReadState;
  given: unknown | null;
  tries: number;
  asked_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type NoteReadNew = Partial<NoteReadRow> & Pick<NoteReadRow, 'id' | 'space_id' | 'to_n' | 'state' | 'created_at' | 'updated_at'>;

/** session.notes.kind (값 목록 CHECK) */
export const NOTE_KIND = ['decided', 'made', 'removed', 'left'] as const;
export type NoteKind = (typeof NOTE_KIND)[number];
/** session.notes.state (값 목록 CHECK) */
export const NOTE_STATE = ['active', 'off'] as const;
export type NoteState = (typeof NOTE_STATE)[number];
/** session.notes.written_by (값 목록 CHECK) */
export const NOTE_WRITTEN_BY = ['ai', 'person'] as const;
export type NoteWrittenBy = (typeof NOTE_WRITTEN_BY)[number];
/** session.notes.closed_by (값 목록 CHECK) */
export const NOTE_CLOSED_BY = ['ai', 'person'] as const;
export type NoteClosedBy = (typeof NOTE_CLOSED_BY)[number];
/** session.notes.ended_how (값 목록 CHECK) */
export const NOTE_ENDED_HOW = ['done', 'gone'] as const;
export type NoteEndedHow = (typeof NOTE_ENDED_HOW)[number];
/** session.notes */
export interface NoteRow {
  id: string;
  space_id: string;
  session_id: string;
  from_n: number;
  n: number;
  kind: NoteKind;
  note: string;
  state: NoteState;
  written_by: NoteWrittenBy;
  closed_by: NoteClosedBy | null;
  replaced_by: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
  ended_session_id: string | null;
  ended_n: number | null;
  ended_how: NoteEndedHow | null;
  kept_at: Date | null;
}
export type NoteNew = Partial<NoteRow> & Pick<NoteRow, 'id' | 'space_id' | 'session_id' | 'from_n' | 'n' | 'kind' | 'note' | 'state' | 'written_by' | 'created_at' | 'updated_at'>;

/** session.plan_budgets.kind (값 목록 CHECK) */
export const PLAN_BUDGET_KIND = ['chat', 'code', 'browser'] as const;
export type PlanBudgetKind = (typeof PLAN_BUDGET_KIND)[number];
/** session.plan_budgets */
export interface PlanBudgetRow {
  id: string;
  space_id: string;
  kind: PlanBudgetKind;
  budget: number;
  request_id: string;
  created_at: Date;
}
export type PlanBudgetNew = Partial<PlanBudgetRow> & Pick<PlanBudgetRow, 'id' | 'space_id' | 'kind' | 'budget' | 'request_id' | 'created_at'>;

/** session.plan_marks.mark (값 목록 CHECK) */
export const PLAN_MARK_MARK = ['drop', 'pin', 'undo'] as const;
export type PlanMarkMark = (typeof PLAN_MARK_MARK)[number];
/** session.plan_marks */
export interface PlanMarkRow {
  id: string;
  space_id: string;
  chat_id: string;
  session_id: string;
  n: number | null;
  mark: PlanMarkMark;
  request_id: string;
  created_at: Date;
}
export type PlanMarkNew = Partial<PlanMarkRow> & Pick<PlanMarkRow, 'id' | 'space_id' | 'chat_id' | 'session_id' | 'mark' | 'request_id' | 'created_at'>;

/** session.plan_prefs.choose (값 목록 CHECK) */
export const PLAN_PREF_CHOOSE = ['model', 'score'] as const;
export type PlanPrefChoose = (typeof PLAN_PREF_CHOOSE)[number];
/** session.plan_prefs */
export interface PlanPrefRow {
  id: string;
  space_id: string;
  choose: PlanPrefChoose;
  request_id: string;
  created_at: Date;
}
export type PlanPrefNew = Partial<PlanPrefRow> & Pick<PlanPrefRow, 'id' | 'space_id' | 'choose' | 'request_id' | 'created_at'>;

/** session.plans */
export interface PlanRow {
  id: string;
  space_id: string;
  task_id: string | null;
  chat_id: string | null;
  request: string;
  signals: unknown;
  picks: unknown;
  ms: number;
  created_at: Date;
  device_id: string | null;
  client_session: string | null;
  reading: string | null;
}
export type PlanNew = Partial<PlanRow> & Pick<PlanRow, 'id' | 'space_id' | 'request' | 'signals' | 'picks' | 'ms' | 'created_at'>;

/** session.raw_chunks */
export interface RawChunkRow {
  session_id: string;
  from_byte: number;
  to_byte: number;
  blob_hash: string;
  created_at: Date;
}
export type RawChunkNew = Partial<RawChunkRow> & Pick<RawChunkRow, 'session_id' | 'from_byte' | 'to_byte' | 'blob_hash'>;

/** session.rule_proofs.kind (값 목록 CHECK) */
export const RULE_PROOF_KIND = ['said', 'broken'] as const;
export type RuleProofKind = (typeof RULE_PROOF_KIND)[number];
/** session.rule_proofs */
export interface RuleProofRow {
  id: string;
  space_id: string;
  rule_id: string;
  session_id: string;
  n: number;
  talk_id: string;
  owner_id: string | null;
  kind: RuleProofKind;
  said: string;
  said_at: Date;
  created_at: Date;
}
export type RuleProofNew = Partial<RuleProofRow> & Pick<RuleProofRow, 'id' | 'space_id' | 'rule_id' | 'session_id' | 'n' | 'talk_id' | 'kind' | 'said' | 'said_at' | 'created_at'>;

/** session.rule_reads.state (값 목록 CHECK) */
export const RULE_READ_STATE = ['taken', 'done'] as const;
export type RuleReadState = (typeof RULE_READ_STATE)[number];
/** session.rule_reads */
export interface RuleReadRow {
  id: string;
  space_id: string;
  to_n: number;
  state: RuleReadState;
  given: unknown | null;
  tries: number;
  asked_at: Date | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type RuleReadNew = Partial<RuleReadRow> & Pick<RuleReadRow, 'id' | 'space_id' | 'to_n' | 'state' | 'created_at' | 'updated_at'>;

/** session.rules.state (값 목록 CHECK) */
export const RULE_STATE = ['candidate', 'active', 'off'] as const;
export type RuleState = (typeof RULE_STATE)[number];
/** session.rules.written_by (값 목록 CHECK) */
export const RULE_WRITTEN_BY = ['ai', 'person'] as const;
export type RuleWrittenBy = (typeof RULE_WRITTEN_BY)[number];
/** session.rules.closed_by (값 목록 CHECK) */
export const RULE_CLOSED_BY = ['ai', 'person'] as const;
export type RuleClosedBy = (typeof RULE_CLOSED_BY)[number];
/** session.rules */
export interface RuleRow {
  id: string;
  space_id: string;
  owner_id: string | null;
  team: boolean;
  place: string | null;
  rule: string;
  state: RuleState;
  written_by: RuleWrittenBy;
  active_at: Date | null;
  closed_by: RuleClosedBy | null;
  replaced_by: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}
export type RuleNew = Partial<RuleRow> & Pick<RuleRow, 'id' | 'space_id' | 'rule' | 'state' | 'written_by' | 'created_at' | 'updated_at'>;

/** session.sessions.tool (값 목록 CHECK) */
export const SESSION_TOOL = ['claude_code', 'codex'] as const;
export type SessionTool = (typeof SESSION_TOOL)[number];
/** session.sessions.parent_kind (값 목록 CHECK) */
export const SESSION_PARENT_KIND = ['subagent', 'fork', 'clear'] as const;
export type SessionParentKind = (typeof SESSION_PARENT_KIND)[number];
/** session.sessions.origin (값 목록 CHECK) */
export const SESSION_ORIGIN = ['device', 'moda', 'hub'] as const;
export type SessionOrigin = (typeof SESSION_ORIGIN)[number];
/** session.sessions */
export interface SessionRow {
  id: string;
  space_id: string;
  device_id: string;
  tool: SessionTool;
  file_key: string;
  source_id: string | null;
  parent_id: string | null;
  parent_kind: SessionParentKind | null;
  parent_source_id: string | null;
  cwd: string | null;
  branch: string | null;
  cli_version: string | null;
  model: string | null;
  title: string | null;
  started_at: Date | null;
  last_at: Date | null;
  raw_bytes: number;
  line_count: number;
  parse_rev: number;
  parse_state: unknown | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  origin: SessionOrigin;
  chat_id: string | null;
  task_id: string | null;
  given_title: string | null;
  owner_id: string | null;
  repo: string | null;
}
export type SessionNew = Partial<SessionRow> & Pick<SessionRow, 'id' | 'space_id' | 'device_id' | 'tool' | 'file_key' | 'parse_rev'>;

/** session.share_marks.mark (값 목록 CHECK) */
export const SHARE_MARK_MARK = ['misfit', 'withhold', 'undo'] as const;
export type ShareMarkMark = (typeof SHARE_MARK_MARK)[number];
/** session.share_marks */
export interface ShareMarkRow {
  id: string;
  space_id: string;
  session_id: string;
  mark: ShareMarkMark;
  n: number | null;
  plan_id: string | null;
  device_id: string | null;
  created_at: Date;
}
export type ShareMarkNew = Partial<ShareMarkRow> & Pick<ShareMarkRow, 'id' | 'space_id' | 'session_id' | 'mark' | 'created_at'>;

/** session.turn_targets.kind (값 목록 CHECK) */
export const TURN_TARGET_KIND = ['site', 'repo', 'file', 'command', 'pr', 'app'] as const;
export type TurnTargetKind = (typeof TURN_TARGET_KIND)[number];
/** session.turn_targets.verb (값 목록 CHECK) */
export const TURN_TARGET_VERB = ['read', 'write', 'run', 'fetch', 'call', 'say'] as const;
export type TurnTargetVerb = (typeof TURN_TARGET_VERB)[number];
/** session.turn_targets */
export interface TurnTargetRow {
  turn_id: string;
  session_id: string;
  kind: TurnTargetKind;
  key: string;
  verb: TurnTargetVerb;
  weight: number;
  hits: number;
  failed: number;
  first_seq: number;
}
export type TurnTargetNew = Partial<TurnTargetRow> & Pick<TurnTargetRow, 'turn_id' | 'session_id' | 'kind' | 'key' | 'verb' | 'weight' | 'hits' | 'first_seq'>;

/** session.turns */
export interface TurnRow {
  id: string;
  session_id: string;
  n: number;
  seq_from: number;
  seq_to: number;
  start_at: Date | null;
  end_at: Date | null;
  ask: string | null;
  decision: string | null;
  errors: number;
  ended_failed: boolean;
  interrupted: boolean;
  terms: readonly string[];
}
export type TurnNew = Partial<TurnRow> & Pick<TurnRow, 'id' | 'session_id' | 'n' | 'seq_from' | 'seq_to'>;

/** session.unknowns */
export interface UnknownRow {
  session_id: string;
  type: string;
  count: number;
}
export type UnknownNew = Partial<UnknownRow> & Pick<UnknownRow, 'session_id' | 'type' | 'count'>;

/** session.uses.via (값 목록 CHECK) */
export const USE_VIA = ['prompt', 'read'] as const;
export type UseVia = (typeof USE_VIA)[number];
/** session.uses */
export interface UseRow {
  id: string;
  space_id: string;
  plan_id: string | null;
  task_id: string | null;
  chat_id: string | null;
  session_id: string;
  seq_from: number;
  seq_to: number;
  via: UseVia;
  at: Date;
}
export type UseNew = Partial<UseRow> & Pick<UseRow, 'id' | 'space_id' | 'session_id' | 'seq_from' | 'seq_to' | 'via' | 'at'>;
