// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** search.articles */
export interface ArticleRow {
  id: string;
  space_id: string;
  key: string;
  population_hash: string;
  category: string;
  reading: unknown;
  body: unknown;
  card_ids: readonly string[];
  base_article_id: string | null;
  write_id: string;
  created_at: Date;
}
export type ArticleNew = Partial<ArticleRow> & Pick<ArticleRow, 'id' | 'space_id' | 'key' | 'population_hash' | 'reading' | 'body' | 'card_ids' | 'write_id'>;

/** search.cards.kind (값 목록 CHECK) */
export const CARD_KIND = ['event', 'place', 'policy', 'notice', 'fact', 'news', 'output'] as const;
export type CardKind = (typeof CARD_KIND)[number];
/** search.cards.created_by (값 목록 CHECK) */
export const CARD_CREATED_BY = ['owner', 'ai', 'collector'] as const;
export type CardCreatedBy = (typeof CARD_CREATED_BY)[number];
/** search.cards */
export interface CardRow {
  id: string;
  space_id: string;
  kind: CardKind;
  category: string;
  title: string;
  line: string;
  facts: unknown;
  region: string | null;
  starts_on: string | null;
  ends_on: string | null;
  topics: readonly string[];
  quote: string;
  url: string;
  source_name: string;
  license: string;
  fetched_at: Date;
  grep_text: string;
  digest: string;
  expires_at: Date | null;
  replaced_by: string | null;
  task_id: string | null;
  created_by: CardCreatedBy;
  version: number;
  created_at: Date;
  collect_id: string | null;
  feed_id: string | null;
}
export type CardNew = Partial<CardRow> & Pick<CardRow, 'id' | 'space_id' | 'kind' | 'category' | 'title' | 'line' | 'url' | 'source_name' | 'fetched_at' | 'grep_text' | 'digest' | 'created_by'>;

/** search.clicks */
export interface ClickRow {
  id: string;
  space_id: string;
  query_id: string;
  card_id: string;
  created_at: Date;
}
export type ClickNew = Partial<ClickRow> & Pick<ClickRow, 'id' | 'space_id' | 'query_id' | 'card_id'>;

/** search.collects.why (값 목록 CHECK) */
export const COLLECT_WHY = ['request', 'daily'] as const;
export type CollectWhy = (typeof COLLECT_WHY)[number];
/** search.collects.status (값 목록 CHECK) */
export const COLLECT_STATUS = ['collecting', 'done', 'failed'] as const;
export type CollectStatus = (typeof COLLECT_STATUS)[number];
/** search.collects */
export interface CollectRow {
  id: string;
  space_id: string;
  topic_id: string | null;
  key: string;
  q: string;
  reading: unknown;
  why: CollectWhy;
  slot: string;
  status: CollectStatus;
  task_id: string | null;
  cards: number;
  note: string;
  version: number;
  created_at: Date;
  finished_at: Date | null;
}
export type CollectNew = Partial<CollectRow> & Pick<CollectRow, 'id' | 'space_id' | 'key' | 'q' | 'why' | 'slot'>;

/** search.deliveries.status (값 목록 CHECK) */
export const DELIVERY_STATUS = ['pending', 'sent', 'failed', 'skipped'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUS)[number];
/** search.deliveries */
export interface DeliveryRow {
  id: string;
  space_id: string;
  issue_id: string;
  subscription_id: string;
  reader_id: string;
  status: DeliveryStatus;
  tries: number;
  error: string;
  claimed_at: Date | null;
  sent_at: Date | null;
  version: number;
  created_at: Date;
}
export type DeliveryNew = Partial<DeliveryRow> & Pick<DeliveryRow, 'id' | 'space_id' | 'issue_id' | 'subscription_id' | 'reader_id'>;

/** search.feeds.kind (값 목록 CHECK) */
export const FEED_KIND = ['event', 'place', 'policy', 'notice', 'fact', 'news'] as const;
export type FeedKind = (typeof FEED_KIND)[number];
/** search.feeds.status (값 목록 CHECK) */
export const FEED_STATUS = ['active', 'paused'] as const;
export type FeedStatus = (typeof FEED_STATUS)[number];
/** search.feeds */
export interface FeedRow {
  id: string;
  space_id: string;
  topic_id: string;
  name: string;
  url: string;
  key_ciphertext: Buffer | null;
  key_nonce: Buffer | null;
  items_path: string;
  fields: unknown;
  kind: FeedKind;
  source_name: string;
  license: string;
  status: FeedStatus;
  last_slot: string | null;
  last_run_at: Date | null;
  last_cards: number;
  last_error: string;
  version: number;
  created_at: Date;
}
export type FeedNew = Partial<FeedRow> & Pick<FeedRow, 'id' | 'space_id' | 'topic_id' | 'name' | 'url' | 'fields' | 'kind' | 'source_name'>;

/** search.goldens.status (값 목록 CHECK) */
export const GOLDEN_STATUS = ['candidate', 'active', 'retired'] as const;
export type GoldenStatus = (typeof GOLDEN_STATUS)[number];
/** search.goldens.created_by (값 목록 CHECK) */
export const GOLDEN_CREATED_BY = ['owner', 'ai'] as const;
export type GoldenCreatedBy = (typeof GOLDEN_CREATED_BY)[number];
/** search.goldens */
export interface GoldenRow {
  id: string;
  space_id: string;
  q: string;
  must: readonly string[];
  must_not: readonly string[];
  status: GoldenStatus;
  created_by: GoldenCreatedBy;
  task_id: string | null;
  version: number;
  created_at: Date;
}
export type GoldenNew = Partial<GoldenRow> & Pick<GoldenRow, 'id' | 'space_id' | 'q' | 'must' | 'status' | 'created_by'>;

/** search.issue_images */
export interface IssueImageRow {
  id: string;
  issue_id: string;
  page: number;
  blob_hash: string;
  width: number;
  height: number;
  created_at: Date;
}
export type IssueImageNew = Partial<IssueImageRow> & Pick<IssueImageRow, 'id' | 'issue_id' | 'page' | 'blob_hash' | 'width' | 'height'>;

/** search.issues.cadence (값 목록 CHECK) */
export const ISSUE_CADENCE = ['daily', 'weekly', 'once'] as const;
export type IssueCadence = (typeof ISSUE_CADENCE)[number];
/** search.issues.format (값 목록 CHECK) */
export const ISSUE_FORMAT = ['newsletter', 'list', 'calendar'] as const;
export type IssueFormat = (typeof ISSUE_FORMAT)[number];
/** search.issues.status (값 목록 CHECK) */
export const ISSUE_STATUS = ['collecting', 'writing', 'ready', 'sending', 'sent', 'skipped'] as const;
export type IssueStatus = (typeof ISSUE_STATUS)[number];
/** search.issues.reason (값 목록 CHECK) */
export const ISSUE_REASON = ['', 'no_news', 'write_failed', 'not_found', 'by_owner'] as const;
export type IssueReason = (typeof ISSUE_REASON)[number];
/** search.issues.origin (값 목록 CHECK) */
export const ISSUE_ORIGIN = ['search', 'workshop'] as const;
export type IssueOrigin = (typeof ISSUE_ORIGIN)[number];
/** search.issues */
export interface IssueRow {
  id: string;
  space_id: string;
  q: string;
  key: string;
  cadence: IssueCadence;
  format: IssueFormat;
  slot: string;
  status: IssueStatus;
  reason: IssueReason;
  card_ids: readonly string[];
  collect_id: string | null;
  write_id: string | null;
  article_id: string | null;
  subject: string;
  markdown: string;
  version: number;
  created_at: Date;
  sent_at: Date | null;
  origin: IssueOrigin;
  origin_ref: string | null;
}
export type IssueNew = Partial<IssueRow> & Pick<IssueRow, 'id' | 'space_id' | 'q' | 'key' | 'cadence' | 'format' | 'slot'>;

/** search.judgments.judged_by (값 목록 CHECK) */
export const JUDGMENT_JUDGED_BY = ['owner', 'ai'] as const;
export type JudgmentJudgedBy = (typeof JUDGMENT_JUDGED_BY)[number];
/** search.judgments */
export interface JudgmentRow {
  id: string;
  space_id: string;
  key: string;
  card_id: string;
  grade: number;
  judged_by: JudgmentJudgedBy;
  task_id: string | null;
  created_at: Date;
}
export type JudgmentNew = Partial<JudgmentRow> & Pick<JudgmentRow, 'id' | 'space_id' | 'key' | 'card_id' | 'grade' | 'judged_by'>;

/** search.loop_runs.kind (값 목록 CHECK) */
export const LOOP_RUN_KIND = ['judge', 'tune', 'credit'] as const;
export type LoopRunKind = (typeof LOOP_RUN_KIND)[number];
/** search.loop_runs.status (값 목록 CHECK) */
export const LOOP_RUN_STATUS = ['open', 'done', 'failed'] as const;
export type LoopRunStatus = (typeof LOOP_RUN_STATUS)[number];
/** search.loop_runs */
export interface LoopRunRow {
  id: string;
  space_id: string;
  kind: LoopRunKind;
  day: string;
  status: LoopRunStatus;
  batch: unknown;
  result: unknown;
  version: number;
  created_at: Date;
  done_at: Date | null;
}
export type LoopRunNew = Partial<LoopRunRow> & Pick<LoopRunRow, 'id' | 'space_id' | 'kind' | 'day'>;

/** search.populations */
export interface PopulationRow {
  id: string;
  space_id: string;
  hash: string;
  card_ids: readonly string[];
  weights_seq: number;
  rules_digest: string;
  created_at: Date;
  trial_id: string | null;
  top_size: number | null;
}
export type PopulationNew = Partial<PopulationRow> & Pick<PopulationRow, 'id' | 'space_id' | 'hash' | 'card_ids' | 'weights_seq' | 'rules_digest'>;

/** search.queries.asked_by (값 목록 CHECK) */
export const QUERY_ASKED_BY = ['owner', 'ai', 'visitor', 'reader'] as const;
export type QueryAskedBy = (typeof QUERY_ASKED_BY)[number];
/** search.queries.arm (값 목록 CHECK) */
export const QUERY_ARM = ['now', 'pilot'] as const;
export type QueryArm = (typeof QUERY_ARM)[number];
/** search.queries */
export interface QueryRow {
  id: string;
  space_id: string;
  q: string;
  key: string;
  reading: unknown;
  population_hash: string;
  size: number;
  asked_by: QueryAskedBy;
  created_at: Date;
  trial_id: string | null;
  arm: QueryArm | null;
}
export type QueryNew = Partial<QueryRow> & Pick<QueryRow, 'id' | 'space_id' | 'q' | 'key' | 'reading' | 'population_hash' | 'size' | 'asked_by'>;

/** search.quota */
export interface QuotaRow {
  id: string;
  space_id: string;
  free_total: number;
  weekly: number;
  space_daily: number;
  version: number;
  updated_at: Date;
  letters_auto: boolean;
  subscriptions_max: number;
  collects_daily: number;
  requests_open: number;
}
export type QuotaNew = Partial<QuotaRow> & Pick<QuotaRow, 'id' | 'space_id' | 'free_total' | 'weekly' | 'space_daily'>;

/** search.reader_sessions */
export interface ReaderSessionRow {
  id: string;
  reader_id: string;
  token_hash: string;
  expires_at: Date;
  ended_at: Date | null;
  created_at: Date;
}
export type ReaderSessionNew = Partial<ReaderSessionRow> & Pick<ReaderSessionRow, 'id' | 'reader_id' | 'token_hash' | 'expires_at'>;

/** search.readers */
export interface ReaderRow {
  id: string;
  space_id: string;
  email: string | null;
  email_key: string | null;
  terms_version: number;
  privacy_version: number;
  left_at: Date | null;
  version: number;
  created_at: Date;
}
export type ReaderNew = Partial<ReaderRow> & Pick<ReaderRow, 'id' | 'space_id' | 'terms_version' | 'privacy_version'>;

/** search.rules.kind (값 목록 CHECK) */
export const RULE_KIND = ['synonym', 'region', 'when', 'category', 'stop', 'relate'] as const;
export type RuleKind = (typeof RULE_KIND)[number];
/** search.rules.status (값 목록 CHECK) */
export const RULE_STATUS = ['candidate', 'active', 'retired'] as const;
export type RuleStatus = (typeof RULE_STATUS)[number];
/** search.rules.created_by (값 목록 CHECK) */
export const RULE_CREATED_BY = ['owner', 'ai'] as const;
export type RuleCreatedBy = (typeof RULE_CREATED_BY)[number];
/** search.rules */
export interface RuleRow {
  id: string;
  space_id: string;
  kind: RuleKind;
  term: string;
  value: unknown;
  status: RuleStatus;
  created_by: RuleCreatedBy;
  task_id: string | null;
  helpful: number;
  harmful: number;
  version: number;
  created_at: Date;
}
export type RuleNew = Partial<RuleRow> & Pick<RuleRow, 'id' | 'space_id' | 'kind' | 'term' | 'created_by'>;

/** search.subscriptions.cadence (값 목록 CHECK) */
export const SUBSCRIPTION_CADENCE = ['daily', 'weekly', 'once'] as const;
export type SubscriptionCadence = (typeof SUBSCRIPTION_CADENCE)[number];
/** search.subscriptions.format (값 목록 CHECK) */
export const SUBSCRIPTION_FORMAT = ['newsletter', 'list', 'calendar'] as const;
export type SubscriptionFormat = (typeof SUBSCRIPTION_FORMAT)[number];
/** search.subscriptions.status (값 목록 CHECK) */
export const SUBSCRIPTION_STATUS = ['active', 'stopped', 'done'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUS)[number];
/** search.subscriptions */
export interface SubscriptionRow {
  id: string;
  space_id: string;
  reader_id: string;
  q: string;
  key: string;
  category: string;
  region: string;
  cadence: SubscriptionCadence;
  format: SubscriptionFormat;
  collect_id: string | null;
  status: SubscriptionStatus;
  version: number;
  created_at: Date;
  stopped_at: Date | null;
}
export type SubscriptionNew = Partial<SubscriptionRow> & Pick<SubscriptionRow, 'id' | 'space_id' | 'reader_id' | 'q' | 'key' | 'cadence' | 'format'>;

/** search.terms.kind (값 목록 CHECK) */
export const TERM_KIND = ['terms', 'privacy'] as const;
export type TermKind = (typeof TERM_KIND)[number];
/** search.terms */
export interface TermRow {
  id: string;
  space_id: string;
  kind: TermKind;
  version: number;
  body: string;
  created_at: Date;
}
export type TermNew = Partial<TermRow> & Pick<TermRow, 'id' | 'space_id' | 'kind' | 'version' | 'body'>;

/** search.topics.status (값 목록 CHECK) */
export const TOPIC_STATUS = ['candidate', 'active', 'retired'] as const;
export type TopicStatus = (typeof TOPIC_STATUS)[number];
/** search.topics.created_by (값 목록 CHECK) */
export const TOPIC_CREATED_BY = ['owner', 'ai'] as const;
export type TopicCreatedBy = (typeof TOPIC_CREATED_BY)[number];
/** search.topics */
export interface TopicRow {
  id: string;
  space_id: string;
  category: string;
  region: string;
  status: TopicStatus;
  created_by: TopicCreatedBy;
  requests: number;
  version: number;
  created_at: Date;
}
export type TopicNew = Partial<TopicRow> & Pick<TopicRow, 'id' | 'space_id' | 'category' | 'created_by'>;

/** search.trials.status (값 목록 CHECK) */
export const TRIAL_STATUS = ['comparing', 'piloting', 'won', 'lost', 'adopted', 'dropped'] as const;
export type TrialStatus = (typeof TRIAL_STATUS)[number];
/** search.trials.created_by (값 목록 CHECK) */
export const TRIAL_CREATED_BY = ['owner', 'ai'] as const;
export type TrialCreatedBy = (typeof TRIAL_CREATED_BY)[number];
/** search.trials */
export interface TrialRow {
  id: string;
  space_id: string;
  add_rules: unknown;
  retire_rule_ids: readonly string[];
  weights: unknown | null;
  why: string;
  status: TrialStatus;
  skip_pilot: boolean;
  compare: unknown | null;
  pilot: unknown | null;
  created_by: TrialCreatedBy;
  task_id: string | null;
  version: number;
  created_at: Date;
  decided_at: Date | null;
}
export type TrialNew = Partial<TrialRow> & Pick<TrialRow, 'id' | 'space_id' | 'why' | 'created_by'>;

/** search.uses.paid_by (값 목록 CHECK) */
export const USE_PAID_BY = ['free', 'weekly'] as const;
export type UsePaidBy = (typeof USE_PAID_BY)[number];
/** search.uses */
export interface UseRow {
  id: string;
  space_id: string;
  reader_id: string;
  key: string;
  article_id: string;
  paid_by: UsePaidBy;
  week_start: string;
  created_at: Date;
}
export type UseNew = Partial<UseRow> & Pick<UseRow, 'id' | 'space_id' | 'reader_id' | 'key' | 'article_id' | 'paid_by' | 'week_start'>;

/** search.weights.created_by (값 목록 CHECK) */
export const WEIGHT_CREATED_BY = ['owner', 'ai'] as const;
export type WeightCreatedBy = (typeof WEIGHT_CREATED_BY)[number];
/** search.weights */
export interface WeightRow {
  id: string;
  space_id: string;
  seq: number;
  values: unknown;
  created_by: WeightCreatedBy;
  created_at: Date;
}
export type WeightNew = Partial<WeightRow> & Pick<WeightRow, 'id' | 'space_id' | 'seq' | 'values' | 'created_by'>;

/** search.writes.mode (값 목록 CHECK) */
export const WRITE_MODE = ['new', 'diff'] as const;
export type WriteMode = (typeof WRITE_MODE)[number];
/** search.writes.status (값 목록 CHECK) */
export const WRITE_STATUS = ['writing', 'done', 'failed'] as const;
export type WriteStatus = (typeof WRITE_STATUS)[number];
/** search.writes */
export interface WriteRow {
  id: string;
  space_id: string;
  key: string;
  population_hash: string;
  mode: WriteMode;
  base_article_id: string | null;
  reader_id: string | null;
  status: WriteStatus;
  tries: number;
  error: string;
  article_id: string | null;
  version: number;
  created_at: Date;
  finished_at: Date | null;
}
export type WriteNew = Partial<WriteRow> & Pick<WriteRow, 'id' | 'space_id' | 'key' | 'population_hash' | 'mode'>;
