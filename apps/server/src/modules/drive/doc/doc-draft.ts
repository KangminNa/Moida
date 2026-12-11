import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { DocDraftNew, DocDraftRow } from '../drive.tables';

// 문서를 쓰는 중인 상태 하나 (drive.doc_drafts, 파일 D2): Yjs 문서와 그 문서가 출발한 판 번호.
// 판이 아니라 덮어쓴다. 판은 사람이 "버전 저장"을 누를 때만 생긴다 (file_revisions)
export class DocDraft extends TableEntity<DocDraftRow, DocDraftNew> {
  /** 상태의 한도 (표의 CHECK와 같다) */
  static readonly STATE_MAX = 2 * 1024 * 1024;

  static open(spaceId: string, fileId: string, now: Date): DocDraft {
    return new DocDraft(
      {
        id: BaseEntity.newId(),
        file_id: fileId,
        space_id: spaceId,
        state: Buffer.alloc(0),
        base_revision: 0,
        version: 1,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: DocDraftRow): DocDraft {
    return new DocDraft(row);
  }

  /** 쓰는 중 상태를 덮어쓴다. baseRevision은 화면이 문서에 적은 출발 판 번호 (모르면 앞의 값) */
  keep(state: Uint8Array, baseRevision: number | null, now: Date): void {
    if (state.byteLength > DocDraft.STATE_MAX)
      throw new RuleViolation('문서가 너무 길어요').because('draft_too_long');
    this.put('state', Buffer.from(state));
    if (baseRevision !== null) this.put('base_revision', baseRevision);
    this.put('updated_at', now);
  }
}
