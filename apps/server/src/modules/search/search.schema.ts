// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { customType, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { CardCreatedBy, CardKind, QueryAskedBy, RuleCreatedBy, RuleKind, RuleStatus, TermKind, UsePaidBy, WeightCreatedBy, WriteMode, WriteStatus } from './search.tables';

const dateColumn = customType<{ data: string }>({ dataType: () => 'date' });
const searchSchema = pgSchema('search');

/** search.articles */
export const articles = searchSchema.table('articles', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  key: text('key').notNull(),
  population_hash: text('population_hash').notNull(),
  category: text('category').notNull(),
  reading: jsonb('reading').notNull(),
  body: jsonb('body').notNull(),
  card_ids: uuid('card_ids').array().notNull(),
  base_article_id: uuid('base_article_id'),
  write_id: uuid('write_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.cards */
export const cards = searchSchema.table('cards', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<CardKind>().notNull(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  line: text('line').notNull(),
  facts: jsonb('facts').notNull(),
  region: text('region'),
  starts_on: dateColumn('starts_on'),
  ends_on: dateColumn('ends_on'),
  topics: text('topics').array().notNull(),
  quote: text('quote').notNull(),
  url: text('url').notNull(),
  source_name: text('source_name').notNull(),
  license: text('license').notNull(),
  fetched_at: timestamp('fetched_at', { withTimezone: true }).notNull(),
  grep_text: text('grep_text').notNull(),
  digest: text('digest').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }),
  replaced_by: uuid('replaced_by'),
  task_id: uuid('task_id'),
  created_by: text('created_by').$type<CardCreatedBy>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.populations */
export const populations = searchSchema.table('populations', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  hash: text('hash').notNull(),
  card_ids: uuid('card_ids').array().notNull(),
  weights_seq: integer('weights_seq').notNull(),
  rules_digest: text('rules_digest').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.queries */
export const queries = searchSchema.table('queries', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  q: text('q').notNull(),
  key: text('key').notNull(),
  reading: jsonb('reading').notNull(),
  population_hash: text('population_hash').notNull(),
  size: integer('size').notNull(),
  asked_by: text('asked_by').$type<QueryAskedBy>().notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.quota */
export const quota = searchSchema.table('quota', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  free_total: integer('free_total').notNull(),
  weekly: integer('weekly').notNull(),
  space_daily: integer('space_daily').notNull(),
  version: integer('version').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** search.reader_sessions */
export const readerSessions = searchSchema.table('reader_sessions', {
  id: uuid('id').notNull(),
  reader_id: uuid('reader_id').notNull(),
  token_hash: text('token_hash').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.readers */
export const readers = searchSchema.table('readers', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  email: text('email'),
  email_key: text('email_key'),
  terms_version: integer('terms_version').notNull(),
  privacy_version: integer('privacy_version').notNull(),
  left_at: timestamp('left_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.rules */
export const rules = searchSchema.table('rules', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<RuleKind>().notNull(),
  term: text('term').notNull(),
  value: jsonb('value').notNull(),
  status: text('status').$type<RuleStatus>().notNull(),
  created_by: text('created_by').$type<RuleCreatedBy>().notNull(),
  task_id: uuid('task_id'),
  helpful: integer('helpful').notNull(),
  harmful: integer('harmful').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.terms */
export const terms = searchSchema.table('terms', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<TermKind>().notNull(),
  version: integer('version').notNull(),
  body: text('body').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.uses */
export const uses = searchSchema.table('uses', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  reader_id: uuid('reader_id').notNull(),
  key: text('key').notNull(),
  article_id: uuid('article_id').notNull(),
  paid_by: text('paid_by').$type<UsePaidBy>().notNull(),
  week_start: dateColumn('week_start').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.weights */
export const weights = searchSchema.table('weights', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  seq: integer('seq').notNull(),
  values: jsonb('values').notNull(),
  created_by: text('created_by').$type<WeightCreatedBy>().notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.writes */
export const writes = searchSchema.table('writes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  key: text('key').notNull(),
  population_hash: text('population_hash').notNull(),
  mode: text('mode').$type<WriteMode>().notNull(),
  base_article_id: uuid('base_article_id'),
  reader_id: uuid('reader_id'),
  status: text('status').$type<WriteStatus>().notNull(),
  tries: integer('tries').notNull(),
  error: text('error').notNull(),
  article_id: uuid('article_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  finished_at: timestamp('finished_at', { withTimezone: true }),
});
