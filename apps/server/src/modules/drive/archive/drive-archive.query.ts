import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type Actor,
  ArchiveFile,
  ArchiveQuery,
  type ArchiveRow,
  ArchiveTable,
  BaseQuery,
  BlobStore,
  Database,
} from '../../platform';
import { DriveRestore } from './drive-restore';

// drive의 보관 파일 (파일 D1, docs/보관형식.md): 표마다 JSON 하나(DriveRestore.SPECS)와 버전이 가리키는 파일(drive/files/<sha256>).
// 휴지통 것도 싣는다 (영구 삭제가 없다). 프로젝트 id는 다른 모듈의 것이라 비운다 (복원하면 보통 폴더가 된다)
@Injectable()
export class DriveArchiveQuery extends BaseQuery implements OnModuleInit {
  constructor(
    db: Database,
    private readonly archive: ArchiveQuery,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.archive.register('drive', (actor) => this.files(actor));
    this.archive.registerRestore('drive', (files) => DriveRestore.read(files));
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    const sp = actor.spaceId;
    const space = (alias: string) =>
      sp === null ? this.sql`TRUE` : this.sql`${this.sql(`${alias}.space_id`)} = ${sp}`;
    const file = async (name: string, rows: Promise<{ row: ArchiveRow }[]>) =>
      ArchiveTable.file(
        `drive/${name}.json`,
        (await rows).map((r) => r.row),
      );
    const tables = [
      await file(
        'folders',
        this.sql`SELECT (to_jsonb(f) - 'space_id') || '{"project_id": null}'::jsonb AS row
          FROM drive.folders f WHERE ${space('f')} ORDER BY f.id`,
      ),
      await file(
        'files',
        this.sql`SELECT to_jsonb(f) - 'space_id' AS row FROM drive.files f
          WHERE ${space('f')} ORDER BY f.id`,
      ),
      await file(
        'file_revisions',
        this.sql`SELECT to_jsonb(r) AS row FROM drive.file_revisions r
          JOIN drive.files f ON f.id = r.file_id WHERE ${space('f')} ORDER BY r.id`,
      ),
    ];
    const inSpace = sp === null ? this.sql`TRUE` : this.sql`f.space_id = ${sp}`;
    const blobs = await this.sql<{ hash: string; bytes: number }[]>`
      SELECT DISTINCT ON (r.blob_hash) r.blob_hash AS hash, r.size_bytes AS bytes
        FROM drive.file_revisions r JOIN drive.files f ON f.id = r.file_id
       WHERE ${inSpace} AND r.blob_hash IS NOT NULL ORDER BY r.blob_hash`;
    return [
      ...tables,
      ...blobs.map((r) =>
        ArchiveFile.stream(`${DriveRestore.FILES}${r.hash}`, Number(r.bytes), () =>
          this.blobs.open(r.hash),
        ),
      ),
    ];
  }
}
