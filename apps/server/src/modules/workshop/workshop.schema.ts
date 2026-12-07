// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 조건 규칙(platform/base의 TableQuery)이 쓰는 Drizzle 표: 표 이름 · 칸 · 행 타입. 칸 이름은 DB 그대로다.
// drizzle-orm을 직접 가져오는 곳은 이 생성 파일들과 platform/base뿐이다 (모듈 경계 검사).
import { bigint, boolean, customType, integer, jsonb, pgSchema, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { BriefLineByKind, BriefLineEndedBy, BriefLineSection, CommentByKind, DesignFileAppliedByKind, DesignRunActorKind, GrantRole, GrantState, GrantVia, HandoffByKind, ItemByKind, ItemDraftUpdatedByKind, ItemKind, ItemVersionByKind, JoinLinkRole, PenpotMemberRole, PublishByKind, PublishState, ReviewSkipReason, ReviewState, ReviewVerdict, RoomKeyRevokedBy, RoomKind, RoomOpenedBy, RoomRequestState, RoomState, SuggestionByKind, SuggestionClosedByKind, SuggestionState, TemplateKind, TemplateProposalState, TemplateVersionByKind } from './workshop.tables';

const byteaColumn = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const workshopSchema = pgSchema('workshop');

/** workshop.brief_lines */
export const briefLines = workshopSchema.table('brief_lines', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  section: text('section').$type<BriefLineSection>().notNull(),
  body: text('body').notNull(),
  by_kind: text('by_kind').$type<BriefLineByKind>().notNull(),
  by_id: uuid('by_id'),
  task_id: uuid('task_id'),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  ended_by: text('ended_by').$type<BriefLineEndedBy>(),
  proposed_end: text('proposed_end'),
  proposed_by: uuid('proposed_by'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.card_pages */
export const cardPages = workshopSchema.table('card_pages', {
  id: uuid('id').notNull(),
  item_version_id: uuid('item_version_id').notNull(),
  page: integer('page').notNull(),
  blob_hash: text('blob_hash').notNull(),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.comments */
export const comments = workshopSchema.table('comments', {
  id: uuid('id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_version_id: uuid('item_version_id'),
  anchor: jsonb('anchor'),
  body: text('body').notNull(),
  by_kind: text('by_kind').$type<CommentByKind>().notNull(),
  by_id: uuid('by_id'),
  resolved_at: timestamp('resolved_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  space_id: uuid('space_id').notNull(),
  review_id: uuid('review_id'),
});

/** workshop.design_files */
export const designFiles = workshopSchema.table('design_files', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_id: uuid('item_id').notNull(),
  ai_file_id: uuid('ai_file_id').notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  applied_at: timestamp('applied_at', { withTimezone: true }),
  applied_by_kind: text('applied_by_kind').$type<DesignFileAppliedByKind>(),
  applied_by_id: uuid('applied_by_id'),
  replaced_file_id: uuid('replaced_file_id'),
});

/** workshop.design_runs */
export const designRuns = workshopSchema.table('design_runs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_id: uuid('item_id').notNull(),
  ai_file_id: uuid('ai_file_id').notNull(),
  actor_kind: text('actor_kind').$type<DesignRunActorKind>().notNull(),
  actor_id: uuid('actor_id'),
  task_id: uuid('task_id'),
  review_id: uuid('review_id'),
  code: text('code').notNull(),
  note: text('note'),
  ok: boolean('ok').notNull(),
  result: text('result').notNull(),
  ms: integer('ms').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.grants */
export const grants = workshopSchema.table('grants', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  member_id: uuid('member_id'),
  project_id: uuid('project_id'),
  room_id: uuid('room_id'),
  role: text('role').$type<GrantRole>().notNull(),
  state: text('state').$type<GrantState>().notNull(),
  via: text('via').$type<GrantVia>().notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.handoffs */
export const handoffs = workshopSchema.table('handoffs', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  from_room_id: uuid('from_room_id').notNull(),
  to_room_id: uuid('to_room_id').notNull(),
  item_version_id: uuid('item_version_id').notNull(),
  note: text('note'),
  by_kind: text('by_kind').$type<HandoffByKind>().notNull(),
  by_id: uuid('by_id'),
  request_id: text('request_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.invites */
export const invites = workshopSchema.table('invites', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  grant_id: uuid('grant_id').notNull(),
  email: text('email'),
  email_key: text('email_key'),
  token_hash: text('token_hash').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  used_at: timestamp('used_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.item_drafts */
export const itemDrafts = workshopSchema.table('item_drafts', {
  id: uuid('id').notNull(),
  item_id: uuid('item_id').notNull(),
  space_id: uuid('space_id').notNull(),
  state: byteaColumn('state').notNull(),
  base_n: integer('base_n').notNull(),
  updated_by_kind: text('updated_by_kind').$type<ItemDraftUpdatedByKind>().notNull(),
  updated_by_id: uuid('updated_by_id'),
  version: integer('version').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** workshop.item_versions */
export const itemVersions = workshopSchema.table('item_versions', {
  id: uuid('id').notNull(),
  item_id: uuid('item_id').notNull(),
  n: integer('n').notNull(),
  body: text('body'),
  blob_hash: text('blob_hash'),
  mime: text('mime'),
  bytes: bigint('bytes', { mode: 'number' }).notNull(),
  output_id: uuid('output_id'),
  by_kind: text('by_kind').$type<ItemVersionByKind>().notNull(),
  by_id: uuid('by_id'),
  engine: text('engine'),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  source_blob_hash: text('source_blob_hash'),
  source_bytes: bigint('source_bytes', { mode: 'number' }).notNull(),
  penpot_revn: integer('penpot_revn'),
  card_slots: jsonb('card_slots'),
  template_version_id: uuid('template_version_id'),
  link: jsonb('link'),
});

/** workshop.items */
export const items = workshopSchema.table('items', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  kind: text('kind').$type<ItemKind>().notNull(),
  title: text('title').notNull(),
  by_kind: text('by_kind').$type<ItemByKind>().notNull(),
  by_id: uuid('by_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  penpot_file_id: uuid('penpot_file_id'),
});

/** workshop.join_links */
export const joinLinks = workshopSchema.table('join_links', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id'),
  room_id: uuid('room_id'),
  role: text('role').$type<JoinLinkRole>().notNull(),
  token_hash: text('token_hash').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  disabled_at: timestamp('disabled_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.penpot_members */
export const penpotMembers = workshopSchema.table('penpot_members', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  member_id: uuid('member_id').notNull(),
  role: text('role').$type<PenpotMemberRole>(),
  joined: boolean('joined').notNull(),
  invite_ciphertext: byteaColumn('invite_ciphertext'),
  invite_nonce: byteaColumn('invite_nonce'),
  error: text('error'),
  version: integer('version').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
});

/** workshop.penpot_settings */
export const penpotSettings = workshopSchema.table('penpot_settings', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  token_ciphertext: byteaColumn('token_ciphertext'),
  token_nonce: byteaColumn('token_nonce'),
  profile_email: text('profile_email'),
  checked_at: timestamp('checked_at', { withTimezone: true }),
  error: text('error'),
  version: integer('version').notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  moda_profile_id: uuid('moda_profile_id'),
  moda_token_ciphertext: byteaColumn('moda_token_ciphertext'),
  moda_token_nonce: byteaColumn('moda_token_nonce'),
  moda_mcp_ciphertext: byteaColumn('moda_mcp_ciphertext'),
  moda_mcp_nonce: byteaColumn('moda_mcp_nonce'),
  moda_checked_at: timestamp('moda_checked_at', { withTimezone: true }),
  moda_error: text('moda_error'),
});

/** workshop.publishes */
export const publishes = workshopSchema.table('publishes', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_id: uuid('item_id').notNull(),
  item_version_id: uuid('item_version_id').notNull(),
  target: text('target').notNull(),
  place: text('place'),
  place_label: text('place_label'),
  subject: text('subject').notNull(),
  intro: text('intro').notNull(),
  state: text('state').$type<PublishState>().notNull(),
  by_kind: text('by_kind').$type<PublishByKind>().notNull(),
  by_id: uuid('by_id'),
  engine: text('engine'),
  note: text('note'),
  sent_ref: uuid('sent_ref'),
  readers: integer('readers'),
  request_id: text('request_id').notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.reviews */
export const reviews = workshopSchema.table('reviews', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_id: uuid('item_id').notNull(),
  item_version_id: uuid('item_version_id').notNull(),
  state: text('state').$type<ReviewState>().notNull(),
  skip_reason: text('skip_reason').$type<ReviewSkipReason>(),
  verdict: text('verdict').$type<ReviewVerdict>(),
  summary: text('summary').notNull(),
  opened_at: timestamp('opened_at', { withTimezone: true }),
  ended_at: timestamp('ended_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.room_keys */
export const roomKeys = workshopSchema.table('room_keys', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  member_id: uuid('member_id').notNull(),
  label: text('label').notNull(),
  token_hash: text('token_hash').notNull(),
  request_id: text('request_id').notNull(),
  expires_at: timestamp('expires_at', { withTimezone: true }).notNull(),
  last_used_at: timestamp('last_used_at', { withTimezone: true }),
  revoked_at: timestamp('revoked_at', { withTimezone: true }),
  revoked_by: text('revoked_by').$type<RoomKeyRevokedBy>(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.room_requests */
export const roomRequests = workshopSchema.table('room_requests', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  member_id: uuid('member_id').notNull(),
  item_version_id: uuid('item_version_id'),
  body: text('body').notNull(),
  state: text('state').$type<RoomRequestState>().notNull(),
  note: text('note'),
  chat_id: uuid('chat_id'),
  request_id: text('request_id').notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.room_templates */
export const roomTemplates = workshopSchema.table('room_templates', {
  room_id: uuid('room_id').notNull(),
  template_id: uuid('template_id').notNull(),
  space_id: uuid('space_id').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.rooms */
export const rooms = workshopSchema.table('rooms', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id'),
  kind: text('kind').$type<RoomKind>().notNull(),
  name: text('name').notNull(),
  goal: text('goal').notNull(),
  state: text('state').$type<RoomState>().notNull(),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull(),
  penpot_team_id: uuid('penpot_team_id'),
  penpot_project_id: uuid('penpot_project_id'),
  talk_budget_micros: bigint('talk_budget_micros', { mode: 'number' }),
  review_first: boolean('review_first').notNull(),
  review_daily: integer('review_daily').notNull(),
  retro: boolean('retro').notNull(),
  site_id: uuid('site_id'),
  opened_by: text('opened_by').$type<RoomOpenedBy>().notNull(),
  opened_task_id: uuid('opened_task_id'),
});

/** workshop.suggestions */
export const suggestions = workshopSchema.table('suggestions', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  room_id: uuid('room_id').notNull(),
  item_id: uuid('item_id').notNull(),
  base_n: integer('base_n').notNull(),
  body: text('body').notNull(),
  note: text('note').notNull(),
  by_kind: text('by_kind').$type<SuggestionByKind>().notNull(),
  by_id: uuid('by_id'),
  engine: text('engine'),
  state: text('state').$type<SuggestionState>().notNull(),
  accepted: integer('accepted').notNull(),
  dropped: integer('dropped').notNull(),
  closed_at: timestamp('closed_at', { withTimezone: true }),
  closed_by_kind: text('closed_by_kind').$type<SuggestionClosedByKind>(),
  closed_by_id: uuid('closed_by_id'),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
  review_id: uuid('review_id'),
});

/** workshop.template_proposals */
export const templateProposals = workshopSchema.table('template_proposals', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  template_id: uuid('template_id').notNull(),
  room_id: uuid('room_id').notNull(),
  task_id: uuid('task_id'),
  base_n: integer('base_n').notNull(),
  guide: text('guide').notNull(),
  rules: jsonb('rules').notNull(),
  reason: text('reason').notNull(),
  state: text('state').$type<TemplateProposalState>().notNull(),
  decided_at: timestamp('decided_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.template_versions */
export const templateVersions = workshopSchema.table('template_versions', {
  id: uuid('id').notNull(),
  template_id: uuid('template_id').notNull(),
  n: integer('n').notNull(),
  guide: text('guide').notNull(),
  rules: jsonb('rules').notNull(),
  html: text('html'),
  css: text('css'),
  width: integer('width'),
  height: integer('height'),
  by_kind: text('by_kind').$type<TemplateVersionByKind>().notNull(),
  proposal_id: uuid('proposal_id'),
  note: text('note').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.templates */
export const templates = workshopSchema.table('templates', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  project_id: uuid('project_id'),
  kind: text('kind').$type<TemplateKind>().notNull(),
  name: text('name').notNull(),
  last_n: integer('last_n').notNull(),
  archived_at: timestamp('archived_at', { withTimezone: true }),
  version: integer('version').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** workshop.version_checks */
export const versionChecks = workshopSchema.table('version_checks', {
  id: uuid('id').notNull(),
  space_id: uuid('space_id').notNull(),
  item_version_id: uuid('item_version_id').notNull(),
  template_version_id: uuid('template_version_id').notNull(),
  issues: jsonb('issues').notNull(),
  created_at: timestamp('created_at', { withTimezone: true }).notNull(),
});
