import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database } from '../../platform';
import { DriveQuery } from '../tree/drive.query';
import { DocDraft } from './doc-draft';
import type { DocDraftInput } from './doc-draft.input';
import { DocDraftRepository } from './doc-draft.repository';

// 같이 쓰기의 저장 (파일 D2): 쓰는 중 상태를 덮어쓴다. CollabHub가 2초 묶음으로 부른다.
// 저장할 때마다 문서를 다시 본다 (그사이 휴지통에 갔으면 404)
@Injectable()
export class DocDraftService extends BaseService {
  constructor(
    db: Database,
    private readonly drive: DriveQuery,
  ) {
    super(db);
  }

  async keep(actor: Actor, req: DocDraftInput): Promise<void> {
    const spaceId = await this.drive.assertOpenDoc(actor, req.fileId);
    await this.transaction(async (tx) => {
      const repo = new DocDraftRepository(tx);
      const now = new Date();
      const draft =
        (await repo.lockOf(spaceId, req.fileId)) ?? DocDraft.open(spaceId, req.fileId, now);
      draft.keep(req.state, req.baseRevision, now);
      await repo.save(draft);
    });
  }
}
