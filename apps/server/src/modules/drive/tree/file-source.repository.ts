import { TableRepository } from '../../platform';
import { fileSources } from '../drive.schema';
import type { FileRevisionMadeBy, FileSourceRow, FileSourceSourceKind } from '../drive.tables';
import { FileSource } from './file-source';

// drive.file_sources ↔ FileSource (F2)
export class FileSourceRepository extends TableRepository<FileSourceRow, FileSource> {
  protected readonly table = fileSources;
  protected readonly noun = '파일 원본';

  protected toEntity(row: FileSourceRow): FileSource {
    return FileSource.restore(row);
  }

  /** 원본 하나의 줄 (잠금, 없으면 null) */
  lockOf(
    spaceId: string,
    kind: FileSourceSourceKind,
    sourceId: string,
  ): Promise<FileSource | null> {
    return this.findOne(
      { space_id: spaceId, source_kind: kind, source_id: sourceId },
      { lock: true },
    );
  }

  /** 파일의 마지막 버전을 만든 쪽 (관리자가 올렸으면 비추기를 멈춘다) */
  async lastMaker(fileId: string): Promise<FileRevisionMadeBy | null> {
    const [row] = await this.sql<{ made_by: FileRevisionMadeBy }[]>`
      SELECT made_by FROM drive.file_revisions WHERE file_id = ${fileId} ORDER BY revision DESC LIMIT 1`;
    return row?.made_by ?? null;
  }
}
