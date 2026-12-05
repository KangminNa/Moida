import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, Forbidden } from '../../platform';
import { ItemDraft } from './item-draft';
import type { ItemDraftInput } from './item-draft.input';
import { ItemDraftQuery } from './item-draft.query';
import { ItemDraftRepository } from './item-draft.repository';

// 같이 쓰기의 저장 (docs/작업장.md 13.1): 고칠 권한(edit) 이상인 사람의 쓰는 중 상태를 덮어쓴다.
// CollabHub가 2초 묶음으로 부른다. 저장할 때마다 자리를 다시 본다 (그사이 권한을 뺐거나 작업을 보관했으면 막힌다)
@Injectable()
export class ItemDraftService extends BaseService {
  constructor(
    db: Database,
    private readonly drafts: ItemDraftQuery,
  ) {
    super(db);
  }

  async keep(actor: Actor, req: ItemDraftInput): Promise<void> {
    const seat = await this.drafts.seat(actor, req.itemId, true);
    seat.assertMay('edit');
    const [kind, id] = seat.by;
    if (kind === 'agent') throw new Forbidden('room_role', '에이전트는 새 판으로 고쳐요');
    const spaceId = seat.room.space_id;
    await this.transaction(async (tx) => {
      const repo = new ItemDraftRepository(tx);
      const now = new Date();
      const draft =
        (await repo.lockOf(spaceId, req.itemId)) ??
        ItemDraft.open({ spaceId, itemId: req.itemId }, [kind, id], now);
      draft.keep(req.state, req.baseN, [kind, id], now);
      await repo.save(draft);
    });
  }
}
