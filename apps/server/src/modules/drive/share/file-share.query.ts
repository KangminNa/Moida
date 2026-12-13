import { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  BlobStore,
  Database,
  NotFound,
  RuleViolation,
  SecretBox,
  ShareLink,
} from '../../platform';
import type { FileRevisionRow } from '../drive.tables';
import { DrivePolicy } from '../tree/drive.policy';
import { DriveContent } from '../tree/drive.query';
import { type FileShareLine, FileShareListView, FileShareView } from './file-share.view';

/**
 * 공유 링크로 내려줄 파일 하나. 머리글은 입구가 붙인다. 어느 사이트의 틀에도 넣지 못하게 (frame-ancestors 'none').
 * HTML은 격리해서 연다: 스크립트는 돌지만 다른 출처라 로그인 쿠키 · API에 닿지 못한다 (결과물 공유와 같다)
 */
export class SharedFile extends DriveContent {
  private static readonly SANDBOX =
    'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';

  constructor(
    name: string,
    mime: string,
    size: number,
    stream: Readable,
    inline: boolean,
    private readonly isolated: boolean,
  ) {
    super(name, mime, size, stream, inline);
  }

  get csp(): string {
    return `${this.isolated ? SharedFile.SANDBOX : DriveContent.CSP}; frame-ancestors 'none'`;
  }
}

// 파일 공유 링크 읽기 (2026-12-13). 목록 · 하나는 관리자만, 링크로 여는 파일은 누구나.
// 링크가 열리는 조건은 이 파일의 SQL 한 곳: 서명이 맞고 · 끄지 않았고 · 기간 안이고 · 파일과 위 폴더가 모두 휴지통에 없다.
// 열리지 않는 까닭은 밖에 알리지 않는다 (없는 링크와 같은 404)
@Injectable()
export class FileShareQuery extends BaseQuery {
  private static readonly LIST_MAX = 100;
  private static readonly MISSING = '없거나 끝난 공유 링크예요';
  /** 문서 · 글자 파일은 글로 보인다 */
  private static readonly TEXT = 'text/plain; charset=utf-8';
  /** 공개 주소 /share/f/<토큰>. 결과물 링크와 열쇠가 다르다 */
  private static readonly LINK = new ShareLink('/share/f/', 'drive-share');

  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 살아 있는 공유 링크, 최근부터. fileId면 그 파일의 것만 */
  async list(actor: Actor, fileId: string | null): Promise<FileShareListView> {
    actor.assertOwner();
    const rows = await this.sql<FileShareLine[]>`
      SELECT s.*, f.name AS file_name, f.revision AS latest_revision FROM drive.file_shares s
      JOIN drive.files f ON f.id = s.file_id
      WHERE s.space_id = ${actor.requireSpace()} AND s.ended_at IS NULL AND s.expires_at > now()
        AND f.deleted_at IS NULL
        ${fileId === null ? this.sql`` : this.sql`AND s.file_id = ${fileId}`}
      ORDER BY s.id DESC LIMIT ${FileShareQuery.LIST_MAX}`;
    const now = new Date();
    return new FileShareListView(rows.map((r) => this.viewOf(r, now)));
  }

  /** 하나 (만들기 · 끄기의 답). 끝난 링크도 */
  async one(actor: Actor, id: string): Promise<FileShareView> {
    actor.assertOwner();
    const [row] = await this.sql<FileShareLine[]>`
      SELECT s.*, f.name AS file_name, f.revision AS latest_revision FROM drive.file_shares s
      JOIN drive.files f ON f.id = s.file_id
      WHERE s.space_id = ${actor.requireSpace()} AND s.id = ${id}`;
    if (!row) throw new NotFound('공유 링크를 찾을 수 없어요');
    return this.viewOf(row, new Date());
  }

  /**
   * 공유할 버전 (만들기 전에 Service가 묻는다): 이 공간의 파일이고 위 폴더가 살아 있어야 하고(아니면 404),
   * 파일이 휴지통에 없어야 하고(422 file_trashed), 고른 버전이 있어야 한다(422 no_revision). revision이 없으면 지금 버전
   */
  async shareableRevision(actor: Actor, fileId: string, revision: number | null): Promise<number> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [file] = await this.sql<
      { revision: number; deleted_at: Date | null; buried: boolean; picked: boolean }[]
    >`
      ${this.chainOf(fileId, spaceId)}
      SELECT f.revision, f.deleted_at,
        EXISTS (SELECT 1 FROM up WHERE up.deleted_at IS NOT NULL) AS buried,
        EXISTS (SELECT 1 FROM drive.file_revisions r
                 WHERE r.file_id = f.id AND r.revision = coalesce(${revision}::int, f.revision)) AS picked
      FROM drive.files f WHERE f.id = ${fileId} AND f.space_id = ${spaceId}`;
    if (!file || file.buried) throw new NotFound('파일을 찾을 수 없어요');
    if (file.deleted_at !== null)
      throw new RuleViolation('휴지통의 파일은 공유할 수 없어요').because('file_trashed');
    if (!file.picked) throw new RuleViolation('없는 버전이에요').because('no_revision');
    return revision ?? file.revision;
  }

  /**
   * 링크로 여는 파일 (누구나). 그림 · PDF · 영상은 미리 보기, HTML은 격리해서, 문서 · 글자 파일은 글로 보이고
   * 나머지는 내려받기. 열리지 않으면 까닭을 가리지 않고 404
   */
  async open(_actor: Actor, token: string): Promise<SharedFile> {
    const id = FileShareQuery.LINK.idOf(this.box, token);
    if (id === null) throw new NotFound(FileShareQuery.MISSING);
    const [row] = await this.sql<FileRevisionRow[]>`
      WITH RECURSIVE up AS (
        SELECT d.id, d.parent_id, d.deleted_at FROM drive.file_shares s
        JOIN drive.files f ON f.id = s.file_id
        JOIN drive.folders d ON d.id = f.folder_id
        WHERE s.id = ${id}
        UNION ALL
        SELECT p.id, p.parent_id, p.deleted_at FROM drive.folders p JOIN up ON p.id = up.parent_id
      )
      SELECT r.* FROM drive.file_shares s
      JOIN drive.files f ON f.id = s.file_id AND f.space_id = s.space_id
      JOIN drive.file_revisions r ON r.file_id = s.file_id AND r.revision = s.revision
      WHERE s.id = ${id} AND s.ended_at IS NULL AND s.expires_at > now() AND f.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM up WHERE up.deleted_at IS NOT NULL)`;
    if (!row) throw new NotFound(FileShareQuery.MISSING);
    return this.fileOf(row);
  }

  private async fileOf(row: FileRevisionRow): Promise<SharedFile> {
    if (row.blob_hash === null) {
      // 문서: 글자 그대로 (격리 머리글 · nosniff라 HTML로 읽히지 않는다)
      const md = Buffer.from(row.body_md ?? '', 'utf8');
      return new SharedFile(
        DrivePolicy.docFileName(row.name),
        FileShareQuery.TEXT,
        md.byteLength,
        Readable.from([md]),
        true,
        false,
      );
    }
    const stream = await this.blobs.open(row.blob_hash);
    const html = row.mime === 'text/html';
    const text = row.mime === 'text/plain' || row.mime === DrivePolicy.DOC_MIME;
    const mime = html ? 'text/html; charset=utf-8' : text ? FileShareQuery.TEXT : row.mime;
    const inline = html || text || DrivePolicy.canInline(row.mime);
    return new SharedFile(row.name, mime, row.size_bytes, stream, inline, html);
  }

  /** 파일의 위 폴더 줄 (up: 맨 위까지, 휴지통 것도) */
  private chainOf(fileId: string, spaceId: string) {
    return this.sql`
      WITH RECURSIVE up AS (
        SELECT d.id, d.parent_id, d.deleted_at FROM drive.files f
        JOIN drive.folders d ON d.id = f.folder_id
        WHERE f.id = ${fileId} AND f.space_id = ${spaceId}
        UNION ALL
        SELECT p.id, p.parent_id, p.deleted_at FROM drive.folders p JOIN up ON p.id = up.parent_id
      )`;
  }

  private viewOf(row: FileShareLine, now: Date): FileShareView {
    return new FileShareView(row, FileShareQuery.LINK.path(this.box, row.id), now);
  }
}
