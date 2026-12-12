import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, type FindHit, type FindInput, FindQuery } from '../../platform';

// 찾기의 파일 몫 (2026-12-12): 살아 있는 파일의 이름 · 문서의 마지막 버전 글. 휴지통의 파일 · 휴지통 폴더 안은 빠진다.
// platform FindQuery에 종류 file로 등록한다 (DriveModule.onModuleInit)
@Injectable()
export class DriveFindQuery extends BaseQuery {
  static readonly KIND = 'file';

  async found(actor: Actor, input: FindInput): Promise<FindHit[]> {
    const spaceId = FindQuery.spaceOf(actor);
    const rows = await this.sql<
      { id: string; name: string; updated_at: Date; place: string | null; snippet: string | null }[]
    >`
      WITH RECURSIVE down AS (
        SELECT f.id, f.name FROM drive.folders f
         WHERE f.space_id = ${spaceId} AND f.parent_id IS NULL AND f.deleted_at IS NULL
        UNION ALL
        SELECT c.id, c.name FROM drive.folders c JOIN down ON c.parent_id = down.id
         WHERE c.deleted_at IS NULL
      )
      SELECT f.id, f.name, f.updated_at, d.name AS place, ${this.foundAround('r.body_md', input)} AS snippet
        FROM drive.files f
        LEFT JOIN down d ON d.id = f.folder_id
        LEFT JOIN drive.file_revisions r ON r.file_id = f.id AND r.revision = f.revision
       WHERE f.space_id = ${spaceId} AND f.deleted_at IS NULL
         AND (f.folder_id IS NULL OR d.id IS NOT NULL)
         AND (${this.foundIn('f.name', input)} OR ${this.foundIn('r.body_md', input)})
       ORDER BY f.updated_at DESC, f.id DESC LIMIT ${input.perKind}`;
    return rows.map((r) => ({
      kind: DriveFindQuery.KIND,
      id: r.id,
      title: r.name,
      snippet: r.snippet,
      at: r.updated_at,
      href: `/admin/drive?file=${r.id}`,
      place: r.place,
    }));
  }
}
