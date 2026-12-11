import { TableRepository } from '../../platform';
import { folders } from '../drive.schema';
import type { FolderRow } from '../drive.tables';
import { DriveFolder } from './drive-folder';

// drive.folders ↔ DriveFolder (파일 D1). 나무를 보는 쿼리(조상 · 높이 · 이름 겹침)와 공간 잠금도 여기 둔다:
// 폴더 · 파일 쓰기는 모두 공간 잠금 하나 안에서 나무를 읽고 정한다 (관리자 한 사람이라 겹침이 드물고, 고리 · 이름 겹침을 막기 쉽다)
export class DriveFolderRepository extends TableRepository<FolderRow, DriveFolder> {
  protected readonly table = folders;
  protected readonly noun = '폴더';

  protected toEntity(row: FolderRow): DriveFolder {
    return DriveFolder.restore(row);
  }

  /** 공간의 드라이브 쓰기를 한 줄로 세운다 (트랜잭션이 끝나면 풀린다) */
  async lockSpace(spaceId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`drive:${spaceId}`}, 0))`;
  }

  /** 같은 공간 · 같은 requestId로 이미 만든 폴더 (공간 잠금 안에서) */
  sent(spaceId: string, requestId: string): Promise<DriveFolder | null> {
    return this.findOne({ space_id: spaceId, request_id: requestId });
  }

  /** 프로젝트의 살아 있는 폴더 */
  ofProject(spaceId: string, projectId: string): Promise<DriveFolder | null> {
    return this.findOne({ space_id: spaceId, project_id: projectId, deleted_at: null });
  }

  /** 맨 위부터 그 폴더까지의 줄 (휴지통 것도). 없는 폴더면 빈 목록 */
  async chain(spaceId: string, folderId: string): Promise<readonly FolderRow[]> {
    const rows = await this.sql<(FolderRow & { depth: number })[]>`
      WITH RECURSIVE up AS (
        SELECT f.*, 0 AS depth FROM drive.folders f WHERE f.id = ${folderId} AND f.space_id = ${spaceId}
        UNION ALL
        SELECT p.*, up.depth + 1 FROM drive.folders p JOIN up ON p.id = up.parent_id
      )
      SELECT * FROM up ORDER BY depth DESC`;
    return rows;
  }

  /** 그 폴더 아래의 높이 (자기 포함, 휴지통 것도: 되살리면 다시 보인다) */
  async height(folderId: string): Promise<number> {
    const [row] = await this.sql<{ h: number }[]>`
      WITH RECURSIVE down AS (
        SELECT id, 1 AS h FROM drive.folders WHERE id = ${folderId}
        UNION ALL
        SELECT c.id, down.h + 1 FROM drive.folders c JOIN down ON c.parent_id = down.id
      )
      SELECT max(h)::int AS h FROM down`;
    return row?.h ?? 1;
  }

  /** 같은 폴더 안에 살아 있는 같은 이름의 폴더가 있는가 (대소문자 무시) */
  async nameTaken(
    spaceId: string,
    parentId: string | null,
    name: string,
    exceptId: string | null,
  ): Promise<boolean> {
    const rows = await this.sql`
      SELECT 1 FROM drive.folders
       WHERE space_id = ${spaceId} AND parent_id IS NOT DISTINCT FROM ${parentId}::uuid
         AND lower(name) = lower(${name}) AND deleted_at IS NULL
         AND id IS DISTINCT FROM ${exceptId}::uuid
       LIMIT 1`;
    return rows.length > 0;
  }
}
