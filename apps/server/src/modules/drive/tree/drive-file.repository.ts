import { TableRepository } from '../../platform';
import { fileRevisions, files } from '../drive.schema';
import type { FileRevisionMadeBy, FileRow } from '../drive.tables';
import { type DriveEditor, DriveFile } from './drive-file';

// drive.files ↔ DriveFile (파일 D1). 새 파일 · 새 버전이면 같은 트랜잭션에서 버전 표(drive.file_revisions, 추가만)에 한 줄
export class DriveFileRepository extends TableRepository<FileRow, DriveFile> {
  protected readonly table = files;
  protected readonly noun = '파일';

  protected toEntity(row: FileRow): DriveFile {
    return DriveFile.restore(row);
  }

  /** 같은 공간 · 같은 requestId로 이미 올린 파일 (공간 잠금 안에서) */
  sent(spaceId: string, requestId: string): Promise<DriveFile | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 파일을 저장하고, 새 파일이거나 버전이 올랐으면 지금 버전을 버전 표에 한 줄 */
  async keep(file: DriveFile, editor: DriveEditor, now: Date): Promise<void> {
    const versioned = file.isNew || 'revision' in file.unsaved;
    await this.save(file);
    if (versioned) await this.insertRows(fileRevisions, file.revisionRow(editor, now));
  }

  /** 버전 1을 만든 쪽 (문서를 만든 쪽, D4: Moda는 자기가 만든 문서만 고친다) */
  async firstMaker(fileId: string): Promise<FileRevisionMadeBy> {
    const [row] = await this.sql<{ made_by: FileRevisionMadeBy }[]>`
      SELECT made_by FROM drive.file_revisions WHERE file_id = ${fileId} AND revision = 1`;
    return row?.made_by ?? 'owner';
  }

  /** 같은 폴더 안에 살아 있는 같은 이름의 파일이 있는가 (대소문자 무시) */
  async nameTaken(
    spaceId: string,
    folderId: string | null,
    name: string,
    exceptId: string | null,
  ): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM drive.files
       WHERE space_id = ${spaceId} AND folder_id IS NOT DISTINCT FROM ${folderId}::uuid
         AND lower(name) = lower(${name}) AND deleted_at IS NULL
         AND id IS DISTINCT FROM ${exceptId}::uuid
       LIMIT 1`;
    return rows.length > 0;
  }

  /** 공간의 모든 파일 버전이 쓰는 바이트 (휴지통 포함) */
  async usedBytes(spaceId: string): Promise<number> {
    const [row] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(r.size_bytes) AS bytes FROM drive.file_revisions r
        JOIN drive.files f ON f.id = r.file_id
       WHERE f.space_id = ${spaceId} AND r.blob_hash IS NOT NULL AND r.made_by <> 'mirror'`;
    return Number(row?.bytes ?? 0);
  }
}
