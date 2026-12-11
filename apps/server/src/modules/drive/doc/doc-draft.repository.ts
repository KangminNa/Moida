import { TableRepository } from '../../platform';
import { docDrafts } from '../drive.schema';
import type { DocDraftRow } from '../drive.tables';
import { DocDraft } from './doc-draft';

// drive.doc_drafts ↔ DocDraft. 문서 하나에 한 줄 (file_id 유일)
export class DocDraftRepository extends TableRepository<DocDraftRow, DocDraft> {
  protected readonly table = docDrafts;
  protected readonly noun = '쓰는 중인 문서';

  protected toEntity(row: DocDraftRow): DocDraft {
    return DocDraft.restore(row);
  }

  /** 그 문서의 쓰는 중 상태를 잠근다. 없으면 null */
  lockOf(spaceId: string, fileId: string): Promise<DocDraft | null> {
    return this.findOne({ space_id: spaceId, file_id: fileId }, { lock: true });
  }
}
