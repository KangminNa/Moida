// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** workshop.brief_lines.section (값 목록 CHECK) */
export const BRIEF_LINE_SECTION = ['goal', 'decision', 'rejected', 'feedback', 'question', 'next'] as const;
export type BriefLineSection = (typeof BRIEF_LINE_SECTION)[number];
/** workshop.brief_lines.by_kind (값 목록 CHECK) */
export const BRIEF_LINE_BY_KIND = ['owner', 'agent'] as const;
export type BriefLineByKind = (typeof BRIEF_LINE_BY_KIND)[number];
/** workshop.brief_lines.ended_by (값 목록 CHECK) */
export const BRIEF_LINE_ENDED_BY = ['owner', 'agent'] as const;
export type BriefLineEndedBy = (typeof BRIEF_LINE_ENDED_BY)[number];
/** workshop.brief_lines */
export interface BriefLineRow {
  id: string;
  space_id: string;
  room_id: string;
  section: BriefLineSection;
  body: string;
  by_kind: BriefLineByKind;
  by_id: string | null;
  task_id: string | null;
  ended_at: Date | null;
  ended_by: BriefLineEndedBy | null;
  proposed_end: string | null;
  proposed_by: string | null;
  version: number;
  created_at: Date;
}
export type BriefLineNew = Partial<BriefLineRow> & Pick<BriefLineRow, 'id' | 'space_id' | 'room_id' | 'section' | 'body' | 'by_kind'>;

/** workshop.card_pages */
export interface CardPageRow {
  id: string;
  item_version_id: string;
  page: number;
  blob_hash: string;
  bytes: number;
  width: number;
  height: number;
  created_at: Date;
}
export type CardPageNew = Partial<CardPageRow> & Pick<CardPageRow, 'id' | 'item_version_id' | 'page' | 'blob_hash' | 'bytes' | 'width' | 'height'>;

/** workshop.comments.by_kind (값 목록 CHECK) */
export const COMMENT_BY_KIND = ['owner', 'agent'] as const;
export type CommentByKind = (typeof COMMENT_BY_KIND)[number];
/** workshop.comments */
export interface CommentRow {
  id: string;
  room_id: string;
  item_version_id: string | null;
  anchor: unknown | null;
  body: string;
  by_kind: CommentByKind;
  by_id: string | null;
  resolved_at: Date | null;
  version: number;
  created_at: Date;
  space_id: string;
  review_id: string | null;
}
export type CommentNew = Partial<CommentRow> & Pick<CommentRow, 'id' | 'room_id' | 'body' | 'by_kind' | 'space_id'>;

/** workshop.design_files */
export interface DesignFileRow {
  id: string;
  space_id: string;
  room_id: string;
  item_id: string;
  ai_file_id: string;
  version: number;
  created_at: Date;
  applied_at: Date | null;
  applied_by_kind: string | null;
  applied_by_id: string | null;
  replaced_file_id: string | null;
}
export type DesignFileNew = Partial<DesignFileRow> & Pick<DesignFileRow, 'id' | 'space_id' | 'room_id' | 'item_id' | 'ai_file_id'>;

/** workshop.design_runs */
export interface DesignRunRow {
  id: string;
  space_id: string;
  room_id: string;
  item_id: string;
  ai_file_id: string;
  actor_kind: string;
  actor_id: string | null;
  task_id: string | null;
  review_id: string | null;
  code: string;
  note: string | null;
  ok: boolean;
  result: string;
  ms: number;
  created_at: Date;
}
export type DesignRunNew = Partial<DesignRunRow> & Pick<DesignRunRow, 'id' | 'space_id' | 'room_id' | 'item_id' | 'ai_file_id' | 'actor_kind' | 'code' | 'ok' | 'result' | 'ms'>;

/** workshop.handoffs.by_kind (값 목록 CHECK) */
export const HANDOFF_BY_KIND = ['owner', 'agent'] as const;
export type HandoffByKind = (typeof HANDOFF_BY_KIND)[number];
/** workshop.handoffs */
export interface HandoffRow {
  id: string;
  space_id: string;
  from_room_id: string;
  to_room_id: string;
  item_version_id: string;
  note: string | null;
  by_kind: HandoffByKind;
  by_id: string | null;
  request_id: string;
  created_at: Date;
}
export type HandoffNew = Partial<HandoffRow> & Pick<HandoffRow, 'id' | 'space_id' | 'from_room_id' | 'to_room_id' | 'item_version_id' | 'by_kind' | 'request_id'>;

/** workshop.item_drafts */
export interface ItemDraftRow {
  id: string;
  item_id: string;
  space_id: string;
  state: Buffer;
  base_n: number;
  updated_by_kind: string;
  updated_by_id: string | null;
  version: number;
  updated_at: Date;
}
export type ItemDraftNew = Partial<ItemDraftRow> & Pick<ItemDraftRow, 'id' | 'item_id' | 'space_id' | 'state' | 'updated_by_kind'>;

/** workshop.item_versions.by_kind (값 목록 CHECK) */
export const ITEM_VERSION_BY_KIND = ['owner', 'agent'] as const;
export type ItemVersionByKind = (typeof ITEM_VERSION_BY_KIND)[number];
/** workshop.item_versions */
export interface ItemVersionRow {
  id: string;
  item_id: string;
  n: number;
  body: string | null;
  blob_hash: string | null;
  mime: string | null;
  bytes: number;
  output_id: string | null;
  by_kind: ItemVersionByKind;
  by_id: string | null;
  engine: string | null;
  note: string;
  created_at: Date;
  source_blob_hash: string | null;
  source_bytes: number;
  penpot_revn: number | null;
  card_slots: unknown | null;
  template_version_id: string | null;
  link: unknown | null;
}
export type ItemVersionNew = Partial<ItemVersionRow> & Pick<ItemVersionRow, 'id' | 'item_id' | 'n' | 'by_kind'>;

/** workshop.items.kind (값 목록 CHECK) */
export const ITEM_KIND = ['post', 'file', 'draft', 'penpot', 'card', 'link', 'video'] as const;
export type ItemKind = (typeof ITEM_KIND)[number];
/** workshop.items.by_kind (값 목록 CHECK) */
export const ITEM_BY_KIND = ['owner', 'agent'] as const;
export type ItemByKind = (typeof ITEM_BY_KIND)[number];
/** workshop.items */
export interface ItemRow {
  id: string;
  space_id: string;
  room_id: string;
  kind: ItemKind;
  title: string;
  by_kind: ItemByKind;
  by_id: string | null;
  version: number;
  created_at: Date;
  penpot_file_id: string | null;
}
export type ItemNew = Partial<ItemRow> & Pick<ItemRow, 'id' | 'space_id' | 'room_id' | 'kind' | 'title' | 'by_kind'>;

/** workshop.penpot_settings */
export interface PenpotSettingRow {
  id: string;
  space_id: string;
  token_ciphertext: Buffer | null;
  token_nonce: Buffer | null;
  profile_email: string | null;
  checked_at: Date | null;
  error: string | null;
  version: number;
  updated_at: Date;
  moda_profile_id: string | null;
  moda_token_ciphertext: Buffer | null;
  moda_token_nonce: Buffer | null;
  moda_mcp_ciphertext: Buffer | null;
  moda_mcp_nonce: Buffer | null;
  moda_checked_at: Date | null;
  moda_error: string | null;
}
export type PenpotSettingNew = Partial<PenpotSettingRow> & Pick<PenpotSettingRow, 'id' | 'space_id'>;

/** workshop.reviews.state (값 목록 CHECK) */
export const REVIEW_STATE = ['queued', 'open', 'done', 'skipped', 'failed'] as const;
export type ReviewState = (typeof REVIEW_STATE)[number];
/** workshop.reviews.skip_reason (값 목록 CHECK) */
export const REVIEW_SKIP_REASON = ['newer', 'daily_limit', 'off'] as const;
export type ReviewSkipReason = (typeof REVIEW_SKIP_REASON)[number];
/** workshop.reviews.verdict (값 목록 CHECK) */
export const REVIEW_VERDICT = ['pass', 'fix', 'reject'] as const;
export type ReviewVerdict = (typeof REVIEW_VERDICT)[number];
/** workshop.reviews */
export interface ReviewRow {
  id: string;
  space_id: string;
  room_id: string;
  item_id: string;
  item_version_id: string;
  state: ReviewState;
  skip_reason: ReviewSkipReason | null;
  verdict: ReviewVerdict | null;
  summary: string;
  opened_at: Date | null;
  ended_at: Date | null;
  version: number;
  created_at: Date;
}
export type ReviewNew = Partial<ReviewRow> & Pick<ReviewRow, 'id' | 'space_id' | 'room_id' | 'item_id' | 'item_version_id'>;

/** workshop.room_templates */
export interface RoomTemplateRow {
  room_id: string;
  template_id: string;
  space_id: string;
  created_at: Date;
}
export type RoomTemplateNew = Partial<RoomTemplateRow> & Pick<RoomTemplateRow, 'room_id' | 'template_id' | 'space_id'>;

/** workshop.rooms.kind (값 목록 CHECK) */
export const ROOM_KIND = ['blog', 'design', 'code', 'browser', 'video'] as const;
export type RoomKind = (typeof ROOM_KIND)[number];
/** workshop.rooms.state (값 목록 CHECK) */
export const ROOM_STATE = ['active', 'archived'] as const;
export type RoomState = (typeof ROOM_STATE)[number];
/** workshop.rooms.opened_by (값 목록 CHECK) */
export const ROOM_OPENED_BY = ['owner', 'agent'] as const;
export type RoomOpenedBy = (typeof ROOM_OPENED_BY)[number];
/** workshop.rooms */
export interface RoomRow {
  id: string;
  space_id: string;
  project_id: string | null;
  kind: RoomKind;
  name: string;
  goal: string;
  state: RoomState;
  version: number;
  created_at: Date;
  updated_at: Date;
  penpot_team_id: string | null;
  penpot_project_id: string | null;
  review_first: boolean;
  review_daily: number;
  retro: boolean;
  site_id: string | null;
  opened_by: RoomOpenedBy;
  opened_task_id: string | null;
}
export type RoomNew = Partial<RoomRow> & Pick<RoomRow, 'id' | 'space_id' | 'kind' | 'name'>;

/** workshop.suggestions.state (값 목록 CHECK) */
export const SUGGESTION_STATE = ['open', 'closed'] as const;
export type SuggestionState = (typeof SUGGESTION_STATE)[number];
/** workshop.suggestions */
export interface SuggestionRow {
  id: string;
  space_id: string;
  room_id: string;
  item_id: string;
  base_n: number;
  body: string;
  note: string;
  by_kind: string;
  by_id: string | null;
  engine: string | null;
  state: SuggestionState;
  accepted: number;
  dropped: number;
  closed_at: Date | null;
  closed_by_kind: string | null;
  closed_by_id: string | null;
  version: number;
  created_at: Date;
  review_id: string | null;
}
export type SuggestionNew = Partial<SuggestionRow> & Pick<SuggestionRow, 'id' | 'space_id' | 'room_id' | 'item_id' | 'base_n' | 'body' | 'by_kind'>;

/** workshop.template_proposals.state (값 목록 CHECK) */
export const TEMPLATE_PROPOSAL_STATE = ['pending', 'accepted', 'rejected'] as const;
export type TemplateProposalState = (typeof TEMPLATE_PROPOSAL_STATE)[number];
/** workshop.template_proposals */
export interface TemplateProposalRow {
  id: string;
  space_id: string;
  template_id: string;
  room_id: string;
  task_id: string | null;
  base_n: number;
  guide: string;
  rules: unknown;
  reason: string;
  state: TemplateProposalState;
  decided_at: Date | null;
  version: number;
  created_at: Date;
}
export type TemplateProposalNew = Partial<TemplateProposalRow> & Pick<TemplateProposalRow, 'id' | 'space_id' | 'template_id' | 'room_id' | 'base_n' | 'guide' | 'reason'>;

/** workshop.template_versions.by_kind (값 목록 CHECK) */
export const TEMPLATE_VERSION_BY_KIND = ['owner', 'agent'] as const;
export type TemplateVersionByKind = (typeof TEMPLATE_VERSION_BY_KIND)[number];
/** workshop.template_versions */
export interface TemplateVersionRow {
  id: string;
  template_id: string;
  n: number;
  guide: string;
  rules: unknown;
  html: string | null;
  css: string | null;
  width: number | null;
  height: number | null;
  by_kind: TemplateVersionByKind;
  proposal_id: string | null;
  note: string;
  created_at: Date;
}
export type TemplateVersionNew = Partial<TemplateVersionRow> & Pick<TemplateVersionRow, 'id' | 'template_id' | 'n' | 'by_kind'>;

/** workshop.templates.kind (값 목록 CHECK) */
export const TEMPLATE_KIND = ['post', 'card', 'screen'] as const;
export type TemplateKind = (typeof TEMPLATE_KIND)[number];
/** workshop.templates */
export interface TemplateRow {
  id: string;
  space_id: string;
  project_id: string | null;
  kind: TemplateKind;
  name: string;
  last_n: number;
  archived_at: Date | null;
  version: number;
  created_at: Date;
}
export type TemplateNew = Partial<TemplateRow> & Pick<TemplateRow, 'id' | 'space_id' | 'kind' | 'name'>;

/** workshop.version_checks */
export interface VersionCheckRow {
  id: string;
  space_id: string;
  item_version_id: string;
  template_version_id: string;
  issues: unknown;
  created_at: Date;
}
export type VersionCheckNew = Partial<VersionCheckRow> & Pick<VersionCheckRow, 'id' | 'space_id' | 'item_version_id' | 'template_version_id'>;
