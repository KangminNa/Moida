import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CollabHub } from '../platform';
import { DocDraftInput } from './doc/doc-draft.input';
import { DocDraftQuery } from './doc/doc-draft.query';
import { DocDraftService } from './doc/doc-draft.service';

// drive가 같이 쓰는 문서 (파일 D2): 문서 파일 "drive:<파일 id>". 주인만 붙고, 휴지통의 문서는 열리지 않는다.
// 불러오기 · 저장은 쓰는 중 상태만 다룬다. 판은 만들지 않는다 ("버전 저장"은 doc-revisions 길)
@Injectable()
export class DriveCollab implements OnModuleInit {
  constructor(
    private readonly hub: CollabHub,
    private readonly drafts: DocDraftQuery,
    private readonly writes: DocDraftService,
  ) {}

  onModuleInit(): void {
    this.hub.registerDocs('drive', async (actor, id) => {
      const fileId = DocDraftInput.from(id, new Uint8Array(), {}).fileId;
      await this.drafts.state(actor, fileId);
      return {
        readOnly: false,
        load: () => this.drafts.state(actor, fileId),
        store: (state, meta) => this.writes.keep(actor, DocDraftInput.from(fileId, state, meta)),
      };
    });
  }
}
