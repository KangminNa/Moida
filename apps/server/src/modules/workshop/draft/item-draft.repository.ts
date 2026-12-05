import { TableRepository } from '../../platform';
import { itemDrafts } from '../workshop.schema';
import type { ItemDraftRow } from '../workshop.tables';
import { ItemDraft } from './item-draft';

// workshop.item_drafts ↔ ItemDraft. 결과물 하나에 한 줄 (item_id 유일)
export class ItemDraftRepository extends TableRepository<ItemDraftRow, ItemDraft> {
  protected readonly table = itemDrafts;
  protected readonly noun = '쓰는 중인 글';

  protected toEntity(row: ItemDraftRow): ItemDraft {
    return ItemDraft.restore(row);
  }

  /** 그 결과물의 쓰는 중 상태를 잠근다. 없으면 null */
  lockOf(spaceId: string, itemId: string): Promise<ItemDraft | null> {
    return this.findOne({ space_id: spaceId, item_id: itemId }, { lock: true });
  }
}
