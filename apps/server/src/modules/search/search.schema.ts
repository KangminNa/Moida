// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { boolean, customType, integer, jsonb, pgSchema, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { CardCreatedBy, CardKind, CollectStatus, CollectWhy, DeliveryStatus, FeedKind, FeedStatus, GoldenCreatedBy, GoldenStatus, IssueCadence, IssueFormat, IssueOrigin, IssueReason, IssueStatus, JudgmentJudgedBy, LoopRunKind, LoopRunStatus, QueryArm, QueryAskedBy, RuleCreatedBy, RuleKind, RuleStatus, SubscriptionCadence, SubscriptionFormat, SubscriptionStatus, TermKind, TopicCreatedBy, TopicStatus, TrialCreatedBy, TrialStatus, UsePaidBy, WeightCreatedBy, WriteMode, WriteStatus } from './search.tables';

const dateColumn = customType<{ data: string }>({ dataType: () => 'date' });
const byteaColumn = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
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
  collect_id: uuid('collect_id'),
  feed_id: uuid('feed_id'),
});

/** search.clicks */
export const clicks = searchSchema.table('clicks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  query_id: uuid('query_id').notNull(),
  card_id: uuid('card_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.collects */
export const collects = searchSchema.table('collects', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  topic_id: uuid('topic_id'),
  key: text('key').notNull(),
  q: text('q').notNull(),
  reading: jsonb('reading').notNull(),
  why: text('why').$type<CollectWhy>().notNull(),
  slot: dateColumn('slot').notNull(),
  status: text('status').$type<CollectStatus>().notNull(),
  task_id: uuid('task_id'),
  cards: integer('cards').notNull(),
  note: text('note').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  finished_at: timestamp('finished_at', { withTimezone: true }),
});

/** search.deliveries */
export const deliveries = searchSchema.table('deliveries', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  issue_id: uuid('issue_id').notNull(),
  subscription_id: uuid('subscription_id').notNull(),
  reader_id: uuid('reader_id').notNull(),
  status: text('status').$type<DeliveryStatus>().notNull(),
  tries: integer('tries').notNull(),
  error: text('error').notNull(),
  claimed_at: timestamp('claimed_at', { withTimezone: true }),
  sent_at: timestamp('sent_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.feeds */
export const feeds = searchSchema.table('feeds', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  topic_id: uuid('topic_id').notNull(),
  name: text('name').notNull(),
  url: text('url').notNull(),
  key_ciphertext: byteaColumn('key_ciphertext'),
  key_nonce: byteaColumn('key_nonce'),
  items_path: text('items_path').notNull(),
  fields: jsonb('fields').notNull(),
  kind: text('kind').$type<FeedKind>().notNull(),
  source_name: text('source_name').notNull(),
  license: text('license').notNull(),
  status: text('status').$type<FeedStatus>().notNull(),
  last_slot: dateColumn('last_slot'),
  last_run_at: timestamp('last_run_at', { withTimezone: true }),
  last_cards: integer('last_cards').notNull(),
  last_error: text('last_error').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.goldens */
export const goldens = searchSchema.table('goldens', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  q: text('q').notNull(),
  must: uuid('must').array().notNull(),
  must_not: uuid('must_not').array().notNull(),
  status: text('status').$type<GoldenStatus>().notNull(),
  created_by: text('created_by').$type<GoldenCreatedBy>().notNull(),
  task_id: uuid('task_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.issue_images */
export const issueImages = searchSchema.table('issue_images', {
  id: uuid('id').notNull(),
  issue_id: uuid('issue_id').notNull(),
  page: integer('page').notNull(),
  blob_hash: text('blob_hash').notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.issues */
export const issues = searchSchema.table('issues', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  q: text('q').notNull(),
  key: text('key').notNull(),
  cadence: text('cadence').$type<IssueCadence>().notNull(),
  format: text('format').$type<IssueFormat>().notNull(),
  slot: dateColumn('slot').notNull(),
  status: text('status').$type<IssueStatus>().notNull(),
  reason: text('reason').$type<IssueReason>().notNull(),
  card_ids: uuid('card_ids').array().notNull(),
  collect_id: uuid('collect_id'),
  write_id: uuid('write_id'),
  article_id: uuid('article_id'),
  subject: text('subject').notNull(),
  markdown: text('markdown').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  sent_at: timestamp('sent_at', { withTimezone: true }),
  origin: text('origin').$type<IssueOrigin>().notNull(),
  origin_ref: uuid('origin_ref'),
});

/** search.judgments */
export const judgments = searchSchema.table('judgments', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  key: text('key').notNull(),
  card_id: uuid('card_id').notNull(),
  grade: smallint('grade').notNull(),
  judged_by: text('judged_by').$type<JudgmentJudgedBy>().notNull(),
  task_id: uuid('task_id'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.loop_runs */
export const loopRuns = searchSchema.table('loop_runs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  kind: text('kind').$type<LoopRunKind>().notNull(),
  day: dateColumn('day').notNull(),
  status: text('status').$type<LoopRunStatus>().notNull(),
  batch: jsonb('batch').notNull(),
  result: jsonb('result').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  done_at: timestamp('done_at', { withTimezone: true }),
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
  trial_id: uuid('trial_id'),
  top_size: integer('top_size'),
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
  trial_id: uuid('trial_id'),
  arm: text('arm').$type<QueryArm>(),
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
  letters_auto: boolean('letters_auto').notNull(),
  subscriptions_max: integer('subscriptions_max').notNull(),
  collects_daily: integer('collects_daily').notNull(),
  requests_open: integer('requests_open').notNull(),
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

/** search.subscriptions */
export const subscriptions = searchSchema.table('subscriptions', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  reader_id: uuid('reader_id').notNull(),
  q: text('q').notNull(),
  key: text('key').notNull(),
  category: text('category').notNull(),
  region: text('region').notNull(),
  cadence: text('cadence').$type<SubscriptionCadence>().notNull(),
  format: text('format').$type<SubscriptionFormat>().notNull(),
  collect_id: uuid('collect_id'),
  status: text('status').$type<SubscriptionStatus>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  stopped_at: timestamp('stopped_at', { withTimezone: true }),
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

/** search.topics */
export const topics = searchSchema.table('topics', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  category: text('category').notNull(),
  region: text('region').notNull(),
  status: text('status').$type<TopicStatus>().notNull(),
  created_by: text('created_by').$type<TopicCreatedBy>().notNull(),
  requests: integer('requests').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** search.trials */
export const trials = searchSchema.table('trials', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  add_rules: jsonb('add_rules').notNull(),
  retire_rule_ids: uuid('retire_rule_ids').array().notNull(),
  weights: jsonb('weights'),
  why: text('why').notNull(),
  status: text('status').$type<TrialStatus>().notNull(),
  skip_pilot: boolean('skip_pilot').notNull(),
  compare: jsonb('compare'),
  pilot: jsonb('pilot'),
  created_by: text('created_by').$type<TrialCreatedBy>().notNull(),
  task_id: uuid('task_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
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
