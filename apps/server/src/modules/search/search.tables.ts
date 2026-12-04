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
}
export type CardNew = Partial<CardRow> & Pick<CardRow, 'id' | 'space_id' | 'kind' | 'category' | 'title' | 'line' | 'url' | 'source_name' | 'fetched_at' | 'grep_text' | 'digest' | 'created_by'>;

/** search.populations */
export interface PopulationRow {
  id: string;
  space_id: string;
  hash: string;
  card_ids: readonly string[];
  weights_seq: number;
  rules_digest: string;
  created_at: Date;
}
export type PopulationNew = Partial<PopulationRow> & Pick<PopulationRow, 'id' | 'space_id' | 'hash' | 'card_ids' | 'weights_seq' | 'rules_digest'>;

/** search.queries.asked_by (값 목록 CHECK) */
export const QUERY_ASKED_BY = ['owner', 'ai', 'visitor', 'reader'] as const;
export type QueryAskedBy = (typeof QUERY_ASKED_BY)[number];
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
