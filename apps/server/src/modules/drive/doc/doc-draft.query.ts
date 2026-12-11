import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { docDrafts } from '../drive.schema';
import { DriveQuery } from '../tree/drive.query';

// 같이 쓰기의 읽기 (파일 D2): 주인만, 열 수 있는 문서만 (DriveQuery.assertOpenDoc, 아니면 404)
@Injectable()
export class DocDraftQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly drive: DriveQuery,
  ) {
    super(db);
  }

  /** 저장해 둔 쓰는 중 상태. 없으면 null */
  async state(actor: Actor, fileId: string): Promise<Uint8Array | null> {
    const spaceId = await this.drive.assertOpenDoc(actor, fileId);
    const row = await this.row(docDrafts, { file_id: fileId, space_id: spaceId });
    return row ? new Uint8Array(row.state) : null;
  }
}
