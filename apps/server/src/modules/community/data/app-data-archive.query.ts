import { buffer } from 'node:stream/consumers';
import { Injectable } from '@nestjs/common';
import { type Actor, ArchiveFile, BaseQuery, BlobStore, Database } from '../../platform';
import type { AppFileRow, AppTableRow } from '../community.tables';
import { AppFile } from './app-file';
import { AppTable } from './app-table';

// 보관 형식의 앱 데이터 (Moida 2 S5 남은 일, docs/보관형식.md): 열린 앱 표마다 community/apps/<앱 id>/<표>.json 하나.
// 선언(칸 · 규칙 · 공개 · 기록 · RSS)과 줄 전부(붙인 칸 포함)를 싣는다. 기록 표(<표>__history)는 싣지 않는다.
// 회원이 쓰는 표(write member · owner)는 싣지 않는다: 회원 쪽 데이터는 md 보관 형식에 넣지 않는다 (앱 데이터 내보내기 zip으로).
// 관리자 · 에이전트가 쓰는 표(블로그의 posts)만이고, 늘 비공개 쪽(공개 저장소로 나가지 않음)이다. 복원은 AppDataRestore
// 앱이 받은 그림(칸 종류 file, S5 남은 일)은 community/apps/<앱 id>/files/<해시>.<확장자>. 회원이 올린 그림은 싣지 않는다
@Injectable()
export class AppDataArchiveQuery extends BaseQuery {
  static readonly FORMAT = 1;
  static readonly TYPE = 'app_table';

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  static pathOf(appId: string, table: string): string {
    return `community/apps/${appId}/${table}.json`;
  }

  static filePathOf(appId: string, hash: string, mime: string): string {
    return `community/apps/${appId}/files/${hash}.${AppFile.EXTENSIONS[mime] ?? 'bin'}`;
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    actor.assertOwnerOrSystem();
    const space = actor.spaceId;
    const tables = await this.sql<AppTableRow[]>`
      SELECT * FROM community.app_tables
      WHERE open AND write_rule = 'admin' ${space === null ? this.sql`` : this.sql`AND space_id = ${space}`}
      ORDER BY app_id, name`;
    const files: ArchiveFile[] = [];
    for (const row of tables) {
      const table = AppTable.restore(row);
      const names = table.columnNames.map((c) => `"${c}"`).join(', ');
      const rows = await this.sql.unsafe(
        `SELECT ${names} FROM "${AppTable.schemaOf(row.app_id)}"."${row.name}" ORDER BY id`,
      );
      const body = {
        moida_format: AppDataArchiveQuery.FORMAT,
        moida_type: AppDataArchiveQuery.TYPE,
        app_id: row.app_id,
        table: row.name,
        spec: {
          columns: row.columns,
          read: row.read_rule,
          write: row.write_rule,
          publish: row.publish,
          history: row.history,
          ...(row.feed ? { feed: row.feed } : {}),
        },
        rows: [...rows],
      };
      files.push(
        ArchiveFile.text(
          AppDataArchiveQuery.pathOf(row.app_id, row.name),
          `${JSON.stringify(body, null, 2)}\n`,
        ).keptPrivate(),
      );
    }
    return [...files, ...(await this.pictures(space))];
  }

  /** 관리자 · 에이전트가 앱에 올린 그림 (디스크에 없는 파일은 뺀다: 줄은 남고 그림만 빠진다) */
  private async pictures(space: string | null): Promise<readonly ArchiveFile[]> {
    const rows = await this.sql<Pick<AppFileRow, 'app_id' | 'blob_hash' | 'mime'>[]>`
      SELECT app_id, blob_hash, mime FROM community.app_files
      WHERE by_kind <> 'member' ${space === null ? this.sql`` : this.sql`AND space_id = ${space}`}
      ORDER BY app_id, blob_hash`;
    const files: ArchiveFile[] = [];
    for (const row of rows) {
      if (!(await this.blobs.find(row.blob_hash))) continue;
      const body = await buffer(await this.blobs.open(row.blob_hash));
      const path = AppDataArchiveQuery.filePathOf(row.app_id, row.blob_hash, row.mime);
      files.push(ArchiveFile.bytes(path, body).keptPrivate());
    }
    return files;
  }
}
