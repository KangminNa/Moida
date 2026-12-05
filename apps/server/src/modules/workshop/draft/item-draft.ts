import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { ItemDraftNew, ItemDraftRow } from '../workshop.tables';

// 블로그 글을 같이 쓰는 중인 상태 하나 (workshop.item_drafts, docs/작업장.md 13.3): Yjs 문서와 그 문서가 출발한 판 번호.
// 판이 아니라 덮어쓴다 (원칙 2의 "추가만"은 판 표의 일). 판은 사람이 "버전 저장"을 누를 때만 생긴다
export class ItemDraft extends TableEntity<ItemDraftRow, ItemDraftNew> {
  /** 상태의 한도 (표의 CHECK와 같다) */
  static readonly STATE_MAX = 2 * 1024 * 1024;

  static open(
    fields: { spaceId: string; itemId: string },
    by: [ItemDraftRow['updated_by_kind'], string | null],
    now: Date,
  ): ItemDraft {
    return new ItemDraft(
      {
        id: BaseEntity.newId(),
        item_id: fields.itemId,
        space_id: fields.spaceId,
        state: Buffer.alloc(0),
        base_n: 0,
        updated_by_kind: by[0],
        updated_by_id: by[1],
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: ItemDraftRow): ItemDraft {
    return new ItemDraft(row);
  }

  /** 쓰는 중 상태를 덮어쓴다. baseN은 화면이 문서에 적은 출발 판 번호 (모르면 앞의 값) */
  keep(
    state: Uint8Array,
    baseN: number | null,
    by: [ItemDraftRow['updated_by_kind'], string | null],
    now: Date,
  ): void {
    if (state.byteLength > ItemDraft.STATE_MAX)
      throw new RuleViolation('글이 너무 길어요').because('draft_too_long');
    this.put('state', Buffer.from(state));
    if (baseN !== null) this.put('base_n', baseN);
    this.put('updated_by_kind', by[0]);
    this.put('updated_by_id', by[1]);
    this.put('updated_at', now);
  }
}
