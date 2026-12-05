import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CollabHub } from '../platform';
import { ItemDraftInput } from './draft/item-draft.input';
import { ItemDraftQuery } from './draft/item-draft.query';
import { ItemDraftService } from './draft/item-draft.service';

// workshop이 같이 쓰는 문서 (docs/작업장.md 13장, W2a): 블로그 작업의 글 "item:<결과물 id>".
// 붙을 때 권한(읽기 전용인지)을 보고, 불러오기 · 저장은 그 사람의 자리로 한다. 판은 만들지 않는다 (버전 저장은 지금 길)
@Injectable()
export class WorkshopCollab implements OnModuleInit {
  constructor(
    private readonly hub: CollabHub,
    private readonly drafts: ItemDraftQuery,
    private readonly writes: ItemDraftService,
  ) {}

  onModuleInit(): void {
    this.hub.registerDocs('item', async (actor, id) => {
      const itemId = ItemDraftInput.from(id, new Uint8Array(), {}).itemId;
      const readOnly = await this.drafts.readOnly(actor, itemId);
      return {
        readOnly,
        load: () => this.drafts.state(actor, itemId),
        store: (state, meta) => this.writes.keep(actor, ItemDraftInput.from(itemId, state, meta)),
      };
    });
  }
}
