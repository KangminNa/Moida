// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** blog.app_code_versions.source (값 목록 CHECK) */
export const APP_CODE_VERSION_SOURCE = ['starter', 'upload', 'task', 'restore'] as const;
export type AppCodeVersionSource = (typeof APP_CODE_VERSION_SOURCE)[number];
/** blog.app_code_versions */
export interface AppCodeVersionRow {
  id: string;
  app_id: string;
  space_id: string;
  seq: number;
  files: unknown;
  source: AppCodeVersionSource;
  task_id: string | null;
  run_id: string | null;
  note: string;
  created_at: Date;
  qa: unknown | null;
}
export type AppCodeVersionNew = Partial<AppCodeVersionRow> & Pick<AppCodeVersionRow, 'id' | 'app_id' | 'space_id' | 'seq' | 'files' | 'source'>;

/** blog.apps.kind (값 목록 CHECK) */
export const APP_KIND = ['blog', 'magazine', 'page', 'community'] as const;
export type AppKind = (typeof APP_KIND)[number];
/** blog.apps.visibility (값 목록 CHECK) */
export const APP_VISIBILITY = ['private', 'public'] as const;
export type AppVisibility = (typeof APP_VISIBILITY)[number];
/** blog.apps */
export interface AppRow {
  id: string;
  space_id: string;
  kind: AppKind;
  name: string;
  slug: string;
  description: string;
  visibility: AppVisibility;
  sort: number;
  icon_blob_hash: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  code_seq: number | null;
  code_pending_seq: number | null;
  code_versions: number;
  policy: string;
  home: boolean;
  domain: string | null;
  domain_checked_at: Date | null;
  code_manifest: unknown;
}
export type AppNew = Partial<AppRow> & Pick<AppRow, 'id' | 'space_id' | 'kind' | 'name' | 'slug'>;

/** blog.page_revisions */
export interface PageRevisionRow {
  id: string;
  page_id: string;
  seq: number;
  files: unknown;
  task_id: string;
  run_id: string;
  note: string;
  created_at: Date;
}
export type PageRevisionNew = Partial<PageRevisionRow> & Pick<PageRevisionRow, 'id' | 'page_id' | 'seq' | 'files' | 'task_id' | 'run_id'>;

/** blog.pages.visibility (값 목록 CHECK) */
export const PAGE_VISIBILITY = ['private', 'public'] as const;
export type PageVisibility = (typeof PAGE_VISIBILITY)[number];
/** blog.pages */
export interface PageRow {
  id: string;
  space_id: string;
  name: string;
  title: string;
  visibility: PageVisibility;
  current_seq: number;
  revisions: number;
  version: number;
  created_at: Date;
  updated_at: Date;
  direction: string;
  pending_seq: number | null;
  app_id: string | null;
}
export type PageNew = Partial<PageRow> & Pick<PageRow, 'id' | 'space_id' | 'name' | 'title' | 'current_seq' | 'revisions'>;

/** work.basket_items.kind (값 목록 CHECK) */
export const BASKET_ITEM_KIND = ['session', 'photo', 'file', 'link', 'note'] as const;
export type BasketItemKind = (typeof BASKET_ITEM_KIND)[number];
/** work.basket_items.actor_type (값 목록 CHECK) */
export const BASKET_ITEM_ACTOR_TYPE = ['user', 'device', 'ai', 'system'] as const;
export type BasketItemActorType = (typeof BASKET_ITEM_ACTOR_TYPE)[number];
/** work.basket_items */
export interface BasketItemRow {
  id: string;
  basket_id: string;
  kind: BasketItemKind;
  ref_id: string | null;
  blob_hash: string | null;
  url: string | null;
  title: string | null;
  note: string | null;
  sort: number;
  actor_type: BasketItemActorType;
  actor_id: string | null;
  created_at: Date;
}
export type BasketItemNew = Partial<BasketItemRow> & Pick<BasketItemRow, 'id' | 'basket_id' | 'kind' | 'actor_type'>;

/** work.baskets */
export interface BasketRow {
  id: string;
  space_id: string;
  name: string;
  created_at: Date;
  archived_at: Date | null;
}
export type BasketNew = Partial<BasketRow> & Pick<BasketRow, 'id' | 'space_id'>;
