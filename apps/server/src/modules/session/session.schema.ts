// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { LineKind, LineRole, SessionOrigin, SessionParentKind, SessionTool } from './session.tables';

const sessionSchema = pgSchema('session');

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

/** session.raw_chunks */
export const rawChunks = sessionSchema.table('raw_chunks', {
  session_id: uuid('session_id').notNull(),
  from_byte: bigint('from_byte', { mode: 'number' }).notNull(),
  to_byte: bigint('to_byte', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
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
});

/** session.unknowns */
export const unknowns = sessionSchema.table('unknowns', {
  session_id: uuid('session_id').notNull(),
  type: text('type').notNull(),
  count: integer('count').notNull(),
});
