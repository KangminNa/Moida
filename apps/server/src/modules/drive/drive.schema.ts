// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, customType, integer, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { FileKind, FileRevisionMadeBy, FileSourceSourceKind } from './drive.tables';

const byteaColumn = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const driveSchema = pgSchema('drive');

/** drive.doc_drafts */
export const docDrafts = driveSchema.table('doc_drafts', {
  id: uuid('id').notNull(),
  file_id: uuid('file_id').notNull(),
  space_id: uuid('space_id').notNull(),
  state: byteaColumn('state').notNull(),
  base_revision: integer('base_revision').notNull(),
  version: integer('version').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** drive.file_revisions */
export const fileRevisions = driveSchema.table('file_revisions', {
  id: uuid('id').notNull(),
  file_id: uuid('file_id').notNull(),
  revision: integer('revision').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size_bytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash'),
  body_md: text('body_md'),
  made_by: text('made_by').$type<FileRevisionMadeBy>().notNull(),
  made_by_task: uuid('made_by_task'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  note: text('note'),
});

/** drive.file_shares */
export const fileShares = driveSchema.table('file_shares', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  file_id: uuid('file_id').notNull(),
  revision: integer('revision').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** drive.file_sources */
export const fileSources = driveSchema.table('file_sources', {
  id: uuid('id').notNull(),
  file_id: uuid('file_id').notNull(),
  space_id: uuid('space_id').notNull(),
  source_kind: text('source_kind').$type<FileSourceSourceKind>().notNull(),
  source_id: uuid('source_id').notNull(),
  last_n: integer('last_n').notNull(),
  detached_at: timestamp('detached_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  version: integer('version').notNull(),
});

/** drive.files */
export const files = driveSchema.table('files', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  request_id: text('request_id').notNull(),
  folder_id: uuid('folder_id'),
  name: text('name').notNull(),
  kind: text('kind').$type<FileKind>().notNull(),
  mime: text('mime').notNull(),
  size_bytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  blob_hash: text('blob_hash'),
  revision: integer('revision').notNull(),
  version: integer('version').notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** drive.folders */
export const folders = driveSchema.table('folders', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  request_id: text('request_id').notNull(),
  parent_id: uuid('parent_id'),
  name: text('name').notNull(),
  project_id: uuid('project_id'),
  version: integer('version').notNull(),
  deleted_at: timestamp('deleted_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});
