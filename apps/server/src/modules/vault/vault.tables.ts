// 자동으로 만든 파일이라 고치지 않는다. 마이그레이션 뒤 pnpm db:rows로 다시 만든다 (scripts/db-rows.mjs).
// 표 하나에 인터페이스 하나. 칼럼 이름은 DB 그대로다.
// <이름>New는 새 행에 꼭 적어야 하는 칸이고, 나머지는 DB가 채운다.

/** work.basket_items.kind (값 목록 CHECK) */
export const BASKET_ITEM_KIND = ['photo', 'file', 'link', 'note'] as const;
export type BasketItemKind = (typeof BASKET_ITEM_KIND)[number];
/** work.basket_items.actor_type (값 목록 CHECK) */
export const BASKET_ITEM_ACTOR_TYPE = ['user', 'device', 'ai', 'system'] as const;
export type BasketItemActorType = (typeof BASKET_ITEM_ACTOR_TYPE)[number];
/** work.basket_items */
export interface BasketItemRow {
  id: string;
  basket_id: string;
  kind: BasketItemKind;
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
