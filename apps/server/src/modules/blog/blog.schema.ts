// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { boolean, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { AppCodeVersionSource, AppKind, AppVisibility, BasketItemActorType, BasketItemKind, PageVisibility } from './blog.tables';

const blogSchema = pgSchema('blog');
const workSchema = pgSchema('work');

/** blog.app_code_versions */
export const appCodeVersions = blogSchema.table('app_code_versions', {
  id: uuid('id').notNull(),
  app_id: uuid('app_id').notNull(),
  space_id: uuid('space_id').notNull(),
  seq: integer('seq').notNull(),
  files: jsonb('files').notNull(),
  source: text('source').$type<AppCodeVersionSource>().notNull(),
  task_id: uuid('task_id'),
  run_id: uuid('run_id'),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  qa: jsonb('qa'),
});

/** blog.apps */
export const apps = blogSchema.table('apps', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<AppKind>().notNull(),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  description: text('description').notNull(),
  visibility: text('visibility').$type<AppVisibility>().notNull(),
  sort: integer('sort').notNull(),
  icon_blob_hash: text('icon_blob_hash'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  code_seq: integer('code_seq'),
  code_pending_seq: integer('code_pending_seq'),
  code_versions: integer('code_versions').notNull(),
  policy: text('policy').notNull(),
  home: boolean('home').notNull(),
  domain: text('domain'),
  domain_checked_at: timestamp('domain_checked_at', { withTimezone: true }),
  code_manifest: jsonb('code_manifest').notNull(),
});

/** blog.page_revisions */
export const pageRevisions = blogSchema.table('page_revisions', {
  id: uuid('id').notNull(),
  page_id: uuid('page_id').notNull(),
  seq: integer('seq').notNull(),
  files: jsonb('files').notNull(),
  task_id: uuid('task_id').notNull(),
  run_id: uuid('run_id').notNull(),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** blog.pages */
export const pages = blogSchema.table('pages', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  title: text('title').notNull(),
  visibility: text('visibility').$type<PageVisibility>().notNull(),
  current_seq: integer('current_seq').notNull(),
  revisions: integer('revisions').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  direction: text('direction').notNull(),
  pending_seq: integer('pending_seq'),
  app_id: uuid('app_id'),
});

/** work.basket_items */
export const basketItems = workSchema.table('basket_items', {
  id: uuid('id').notNull(),
  basket_id: uuid('basket_id').notNull(),
  kind: text('kind').$type<BasketItemKind>().notNull(),
  ref_id: uuid('ref_id'),
  blob_hash: text('blob_hash'),
  url: text('url'),
  title: text('title'),
  note: text('note'),
  sort: integer('sort').notNull(),
  actor_type: text('actor_type').$type<BasketItemActorType>().notNull(),
  actor_id: uuid('actor_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** work.baskets */
export const baskets = workSchema.table('baskets', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  name: text('name').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  archived_at: timestamp('archived_at', { withTimezone: true }),
});
