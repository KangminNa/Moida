import { TableRepository } from '../../platform';
import { fileShares } from '../drive.schema';
import type { FileShareRow } from '../drive.tables';
import { FileShare } from './file-share';

// drive.file_shares ↔ FileShare. 불러오기 · 잠그기 · 저장(바뀐 칸만, version으로 늦은 쓰기를 막는다)은 기반이 한다
export class FileShareRepository extends TableRepository<FileShareRow, FileShare> {
  protected readonly table = fileShares;
  protected readonly noun = '공유 링크';

  protected toEntity(row: FileShareRow): FileShare {
    return FileShare.restore(row);
  }
}
