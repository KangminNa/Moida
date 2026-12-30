import { Readable } from 'node:stream';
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
  SecretBox,
} from '../../platform';
import { SessionRepository } from '../push/session.repository';
import { SessionRaw } from '../push/session-raw';
import { SessionRestore } from './session-restore';

// session의 보관 파일 (S1f, docs/보관형식.md): 세션 표 JSON 하나(session/sessions.json)와 세션마다 원본 하나
// (session/raw/<세션 id>.jsonl). 원본은 잠그지 않은 원래 바이트다 (백업 zip은 관리자만 받는다, 2026-12-16 결정).
// 정리본 줄은 싣지 않는다: 복원하면 서버가 원본에서 다시 만든다 (parse_rev 0). 원본은 흘려 쓴다 (크기 = raw_bytes)
@Injectable()
export class SessionArchiveQuery extends BaseQuery implements OnModuleInit {
  constructor(
    db: Database,
    private readonly archive: ArchiveQuery,
    private readonly blobs: BlobStore,
    private readonly box: SecretBox,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.archive.register('session', (actor) => this.files(actor));
    this.archive.registerRestore('session', (files) => SessionRestore.read(files, this.box));
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    const sp = actor.spaceId;
    const space = sp === null ? this.sql`TRUE` : this.sql`s.space_id = ${sp}`;
    const rows = await this.sql<{ row: ArchiveRow; id: string; bytes: string }[]>`
      SELECT to_jsonb(s) - 'space_id' - 'parse_state' AS row,
             s.id, s.raw_bytes AS bytes
        FROM session.sessions s WHERE ${space} ORDER BY s.id`;
    // 보내지 않기로 한 것(F3)은 복원한 뒤에도 지켜져야 한다. 안 맞음은 계획과 함께 싣지 않는다
    const held = await this.sql<{ row: ArchiveRow }[]>`
      SELECT to_jsonb(s) - 'space_id' AS row FROM session.share_marks s
       WHERE ${space} AND s.mark <> 'misfit' ORDER BY s.id`;
    const rules = await this.sql<{ row: ArchiveRow }[]>`
      SELECT to_jsonb(s) - 'space_id' AS row FROM session.rules s WHERE ${space} ORDER BY s.id`;
    const proofs = await this.sql<{ row: ArchiveRow }[]>`
      SELECT to_jsonb(s) - 'space_id' AS row FROM session.rule_proofs s WHERE ${space} ORDER BY s.id`;
    const notes = await this.sql<{ row: ArchiveRow }[]>`
      SELECT to_jsonb(s) - 'space_id' AS row FROM session.notes s WHERE ${space} ORDER BY s.id`;
    return [
      ArchiveTable.file(
        `${SessionRestore.DIR}/rules.json`,
        rules.map((r) => r.row),
      ),
      ArchiveTable.file(
        `${SessionRestore.DIR}/rule_proofs.json`,
        proofs.map((r) => r.row),
      ),
      ArchiveTable.file(
        `${SessionRestore.DIR}/notes.json`,
        notes.map((r) => r.row),
      ),
      ArchiveTable.file(
        `${SessionRestore.DIR}/share_marks.json`,
        held.map((r) => r.row),
      ),
      ArchiveTable.file(
        `${SessionRestore.DIR}/sessions.json`,
        rows.map((r) => r.row),
      ),
      ...rows
        .filter((r) => Number(r.bytes) > 0)
        .map((r) =>
          ArchiveFile.stream(SessionRestore.rawPath(r.id), Number(r.bytes), async () =>
            Readable.from(this.raw(r.id)),
          ),
        ),
    ];
  }

  /** 세션의 원본을 앞에서부터 조각마다 풀어 내놓는다 */
  private async *raw(sessionId: string): AsyncGenerator<Buffer> {
    for (const chunk of await new SessionRepository(this.sql).chunks(sessionId)) {
      const parts: Buffer[] = [];
      for await (const part of await this.blobs.open(chunk.blob_hash)) parts.push(part as Buffer);
      yield SessionRaw.unpack(this.box, Buffer.concat(parts));
    }
  }
}
