// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { LeftReadState, LineKind, LineRole, NoteClosedBy, NoteEndedHow, NoteKind, NoteReadState, NoteState, NoteWrittenBy, PlanBudgetKind, PlanMarkMark, PlanPrefChoose, RuleClosedBy, RuleProofKind, RuleReadState, RuleState, RuleWrittenBy, SessionOrigin, SessionParentKind, SessionTool, ShareMarkMark, TurnTargetKind, TurnTargetVerb, UseVia } from './session.tables';

const sessionSchema = pgSchema('session');

/** session.left_reads */
export const leftReads = sessionSchema.table('left_reads', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  to_n: integer('to_n').notNull(),
  state: text('state').$type<LeftReadState>().notNull(),
  given: jsonb('given'),
  tries: integer('tries').notNull(),
  asked_at: timestamp('asked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** session.lines */
export const lines = sessionSchema.table('lines', {
  session_id: uuid('session_id').notNull(),
  seq: integer('seq').notNull(),
  role: text('role').$type<LineRole>().notNull(),
  kind: text('kind').$type<LineKind>().notNull(),
  tool_name: text('tool_name'),
  text: text('text').notNull(),
  cut: boolean('cut').notNull(),
  at: timestamp('at', { withTimezone: true }),
  source_ref: text('source_ref').notNull(),
});

/** session.note_reads */
export const noteReads = sessionSchema.table('note_reads', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  to_n: integer('to_n').notNull(),
  state: text('state').$type<NoteReadState>().notNull(),
  given: jsonb('given'),
  tries: integer('tries').notNull(),
  asked_at: timestamp('asked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** session.notes */
export const notes = sessionSchema.table('notes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  session_id: uuid('session_id').notNull(),
  from_n: integer('from_n').notNull(),
  n: integer('n').notNull(),
  kind: text('kind').$type<NoteKind>().notNull(),
  note: text('note').notNull(),
  state: text('state').$type<NoteState>().notNull(),
  written_by: text('written_by').$type<NoteWrittenBy>().notNull(),
  closed_by: text('closed_by').$type<NoteClosedBy>(),
  replaced_by: uuid('replaced_by'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
  ended_session_id: uuid('ended_session_id'),
  ended_n: integer('ended_n'),
  ended_how: text('ended_how').$type<NoteEndedHow>(),
  kept_at: timestamp('kept_at', { withTimezone: true }),
});

/** session.plan_budgets */
export const planBudgets = sessionSchema.table('plan_budgets', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<PlanBudgetKind>().notNull(),
  budget: integer('budget').notNull(),
  request_id: text('request_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.plan_marks */
export const planMarks = sessionSchema.table('plan_marks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  chat_id: uuid('chat_id').notNull(),
  session_id: uuid('session_id').notNull(),
  n: integer('n'),
  mark: text('mark').$type<PlanMarkMark>().notNull(),
  request_id: text('request_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.plan_prefs */
export const planPrefs = sessionSchema.table('plan_prefs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  choose: text('choose').$type<PlanPrefChoose>().notNull(),
  request_id: text('request_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.plans */
export const plans = sessionSchema.table('plans', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  task_id: uuid('task_id'),
  chat_id: uuid('chat_id'),
  request: text('request').notNull(),
  signals: jsonb('signals').notNull(),
  picks: jsonb('picks').notNull(),
  ms: integer('ms').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  device_id: uuid('device_id'),
  client_session: text('client_session'),
  reading: text('reading'),
});

/** session.raw_chunks */
export const rawChunks = sessionSchema.table('raw_chunks', {
  session_id: uuid('session_id').notNull(),
  from_byte: bigint('from_byte', { mode: 'number' }).notNull(),
  to_byte: bigint('to_byte', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.rule_proofs */
export const ruleProofs = sessionSchema.table('rule_proofs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  rule_id: uuid('rule_id').notNull(),
  session_id: uuid('session_id').notNull(),
  n: integer('n').notNull(),
  talk_id: uuid('talk_id').notNull(),
  owner_id: uuid('owner_id'),
  kind: text('kind').$type<RuleProofKind>().notNull(),
  said: text('said').notNull(),
  said_at: timestamp('said_at', { withTimezone: true }).notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.rule_reads */
export const ruleReads = sessionSchema.table('rule_reads', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  to_n: integer('to_n').notNull(),
  state: text('state').$type<RuleReadState>().notNull(),
  given: jsonb('given'),
  tries: integer('tries').notNull(),
  asked_at: timestamp('asked_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** session.rules */
export const rules = sessionSchema.table('rules', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  owner_id: uuid('owner_id'),
  team: boolean('team').notNull(),
  place: text('place'),
  rule: text('rule').notNull(),
  state: text('state').$type<RuleState>().notNull(),
  written_by: text('written_by').$type<RuleWrittenBy>().notNull(),
  active_at: timestamp('active_at', { withTimezone: true }),
  closed_by: text('closed_by').$type<RuleClosedBy>(),
  replaced_by: uuid('replaced_by'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** session.sessions */
export const sessions = sessionSchema.table('sessions', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  device_id: uuid('device_id').notNull(),
  tool: text('tool').$type<SessionTool>().notNull(),
  file_key: text('file_key').notNull(),
  source_id: text('source_id'),
  parent_id: uuid('parent_id'),
  parent_kind: text('parent_kind').$type<SessionParentKind>(),
  parent_source_id: text('parent_source_id'),
  cwd: text('cwd'),
  branch: text('branch'),
  cli_version: text('cli_version'),
  model: text('model'),
  title: text('title'),
  started_at: timestamp('started_at', { withTimezone: true }),
  last_at: timestamp('last_at', { withTimezone: true }),
  raw_bytes: bigint('raw_bytes', { mode: 'number' }).notNull(),
  line_count: integer('line_count').notNull(),
  parse_rev: integer('parse_rev').notNull(),
  parse_state: jsonb('parse_state'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  origin: text('origin').$type<SessionOrigin>().notNull(),
  chat_id: uuid('chat_id'),
  task_id: uuid('task_id'),
  given_title: text('given_title'),
  owner_id: uuid('owner_id'),
  repo: text('repo'),
});

/** session.share_marks */
export const shareMarks = sessionSchema.table('share_marks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  session_id: uuid('session_id').notNull(),
  mark: text('mark').$type<ShareMarkMark>().notNull(),
  n: integer('n'),
  plan_id: uuid('plan_id'),
  device_id: uuid('device_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** session.turn_targets */
export const turnTargets = sessionSchema.table('turn_targets', {
  turn_id: uuid('turn_id').notNull(),
  session_id: uuid('session_id').notNull(),
  kind: text('kind').$type<TurnTargetKind>().notNull(),
  key: text('key').notNull(),
  verb: text('verb').$type<TurnTargetVerb>().notNull(),
  weight: integer('weight').notNull(),
  hits: integer('hits').notNull(),
  failed: integer('failed').notNull(),
  first_seq: integer('first_seq').notNull(),
});

/** session.turns */
export const turns = sessionSchema.table('turns', {
  id: uuid('id').notNull(),
  session_id: uuid('session_id').notNull(),
  n: integer('n').notNull(),
  seq_from: integer('seq_from').notNull(),
  seq_to: integer('seq_to').notNull(),
  start_at: timestamp('start_at', { withTimezone: true }),
  end_at: timestamp('end_at', { withTimezone: true }),
  ask: text('ask'),
  decision: text('decision'),
  errors: integer('errors').notNull(),
  ended_failed: boolean('ended_failed').notNull(),
  interrupted: boolean('interrupted').notNull(),
  terms: text('terms').array().notNull(),
});

/** session.unknowns */
export const unknowns = sessionSchema.table('unknowns', {
  session_id: uuid('session_id').notNull(),
  type: text('type').notNull(),
  count: integer('count').notNull(),
});

/** session.uses */
export const uses = sessionSchema.table('uses', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  plan_id: uuid('plan_id'),
  task_id: uuid('task_id'),
  chat_id: uuid('chat_id'),
  session_id: uuid('session_id').notNull(),
  seq_from: integer('seq_from').notNull(),
  seq_to: integer('seq_to').notNull(),
  via: text('via').$type<UseVia>().notNull(),
  at: timestamp('at', { withTimezone: true }).notNull(),
});
