import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  Lookups,
  NotFound,
  ValueList,
} from '../../platform';
import { appFiles } from '../community.schema';
import { APP_FILE_MIME } from '../community.tables';
import type { RowFileInput } from './app-file.input';
import { AppFileRefs } from './app-file-ref.policy';
import { AppTableRepository } from './app-table.repository';

/** 내보낼 그림 하나 (형식 · 크기는 app_files의 값) */
export class AppFileStream {
  constructor(
    readonly mime: string,
    readonly size: number,
    readonly stream: Readable,
  ) {}
}

// 앱 표의 그림 읽기 (S5 남은 일, 칸 종류 file). 방문자의 눈으로만 내보낸다: 누구나 읽는 표(read anyone)의 줄을 회원 쪽 역할로 읽어
// 공개하는 표는 공개한 줄만 보인다 (행 수준 보안). 그 줄의 file 칸이 가리키는 해시가 이 앱이 받은 파일(app_files)일 때만,
// 형식은 그림만. 보이는 앱은 Lookups app(방문자에게는 공개 앱), 미리 보기는 토큰의 앱(app-ticket)
@Injectable()
export class AppFileQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  async publicFile(actor: Actor, appId: string, req: RowFileInput): Promise<AppFileStream> {
    await this.lookups.assertVisible('app', actor, [appId], '없는 앱이에요');
    return this.visitorFile(appId, req);
  }

  async previewFile(actor: Actor, ticket: string, req: RowFileInput): Promise<AppFileStream> {
    const appId = (await this.lookups.visible('app-ticket', actor, [ticket])).get(ticket);
    if (!appId) throw new NotFound('없는 앱이에요');
    return this.visitorFile(appId, req);
  }

  /** hashes 가운데 앱이 받은 파일 (BlobStore.registerUse: 줄이 있는 동안 platform이 지우지 않게) */
  async usedBlobs(_actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    const rows = await this.sql<{ hash: string }[]>`
      SELECT DISTINCT blob_hash AS hash FROM community.app_files
      WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((r) => r.hash);
  }

  private async visitorFile(appId: string, req: RowFileInput): Promise<AppFileStream> {
    const hash = await this.db.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(appId, req.table);
      if (!table?.memberReadable || table.readRule !== 'anyone' || !table.isFileColumn(req.column))
        throw new NotFound('없는 그림이에요');
      await tables.asMember(null);
      const row = await tables.readRow(table, req.id);
      return AppFileRefs.hashOf(row?.[req.column]);
    });
    if (hash === null) throw new NotFound('없는 그림이에요');
    const file = await this.row(appFiles, { app_id: appId, blob_hash: hash });
    if (!file || !ValueList.has(APP_FILE_MIME, file.mime)) throw new NotFound('없는 그림이에요');
    return new AppFileStream(file.mime, file.size, await this.blobs.open(hash));
  }
}
