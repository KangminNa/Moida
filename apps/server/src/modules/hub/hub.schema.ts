// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { GrantHand, GrantMode, HubHand, HubOs, ScriptEventKind, ScriptStatus, TransferDirection } from './hub.tables';

const hubSchema = pgSchema('hub');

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
