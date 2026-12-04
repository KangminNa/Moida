// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** search.cards.kind (값 목록 CHECK) */
export const CARD_KIND = ['event', 'place', 'policy', 'notice', 'fact', 'news', 'output'] as const;
export type CardKind = (typeof CARD_KIND)[number];
/** search.cards.visibility (값 목록 CHECK) */
export const CARD_VISIBILITY = ['public', 'private'] as const;
export type CardVisibility = (typeof CARD_VISIBILITY)[number];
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
  visibility: CardVisibility;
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
export const QUERY_ASKED_BY = ['owner', 'ai', 'visitor'] as const;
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
