import { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  BaseQuery,
  BlobStore,
  Database,
  NotFound,
  Rule,
  RuleViolation,
} from '../../platform';
import { fileRevisions, files, folders } from '../drive.schema';
import type { FileRevisionRow, FileRow, FolderRow } from '../drive.tables';
import type { DriveFindInput, DriveListInput, FileContentInput } from './drive.input';
import { DrivePolicy } from './drive.policy';
import {
  DriveBlobView,
  DriveDocView,
  DriveFileDetailView,
  DriveFileView,
  DriveFolderView,
  DriveListView,
  DriveReadView,
  DriveRevisionView,
  DriveTrashView,
  DriveTreeView,
} from './drive.view';

/** 내려줄 파일 하나 (이름 · 형식 · 크기 · 흐름). 머리글은 입구가 붙인다 */
export class DriveContent {
  /** 열어도 스크립트가 돌지 않게: 그림 · PDF · 영상만 이 사이트 안에서 보인다 */
  static readonly CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'";

  constructor(
    private readonly name: string,
    readonly mime: string,
    readonly size: number,
    readonly stream: Readable,
    private readonly inline: boolean,
  ) {}

  /** Content-Disposition. 한글 이름은 RFC 5987(filename*)로, 옛 브라우저용 이름은 ASCII만 */
  get disposition(): string {
    const ascii = this.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    return `${this.inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(this.name)}`;
  }
}

// 파일 D1 읽기 (2026-12-11). 관리자만. 휴지통에 간 폴더 안은 없는 것처럼 다룬다 (조상 중 하나라도 휴지통이면 404)
@Injectable()
export class DriveQuery extends BaseQuery {
  private static readonly TRASH_MAX = 200;
  /** 이름으로 찾기(D4)의 줄 수 */
  private static readonly FOUND_MAX = 50;

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly policy: DrivePolicy,
  ) {
    super(db);
  }

  /** 폴더 하나(없으면 맨 위)의 안. projectId면 그 프로젝트의 폴더 (없으면 missing) */
  async list(actor: Actor, req: DriveListInput): Promise<DriveListView> {
    actor.assertOwner();
    return this.listIn(actor.requireSpace(), req);
  }

  /** MCP drive (D4, 작업 토큰만): 폴더 하나의 안, query가 있으면 살아 있는 폴더 · 파일의 이름으로 찾기 (새것부터 50개) */
  async find(actor: Actor, req: DriveFindInput): Promise<DriveListView> {
    const spaceId = AgentActor.require(actor).spaceId;
    if (req.query === null) return this.listIn(spaceId, req.place);
    const pattern = `%${req.query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const alive = this.sql`
      WITH RECURSIVE down AS (
        SELECT f.* FROM drive.folders f
         WHERE f.space_id = ${spaceId} AND f.parent_id IS NULL AND f.deleted_at IS NULL
        UNION ALL
        SELECT c.* FROM drive.folders c JOIN down ON c.parent_id = down.id WHERE c.deleted_at IS NULL
      )`;
    const [foundFolders, foundFiles] = await Promise.all([
      this.sql<FolderRow[]>`${alive}
        SELECT * FROM down WHERE name ILIKE ${pattern}
         ORDER BY updated_at DESC LIMIT ${DriveQuery.FOUND_MAX}`,
      this.sql<FileRow[]>`${alive}
        SELECT f.* FROM drive.files f
         WHERE f.space_id = ${spaceId} AND f.deleted_at IS NULL AND f.name ILIKE ${pattern}
           AND (f.folder_id IS NULL OR f.folder_id IN (SELECT id FROM down))
         ORDER BY f.updated_at DESC LIMIT ${DriveQuery.FOUND_MAX}`,
    ]);
    return new DriveListView(
      null,
      [],
      foundFolders.map((f) => new DriveFolderView(f)),
      foundFiles.map((f) => DriveQuery.fileView(f)),
      false,
    );
  }

  /**
   * MCP drive_read (D4, 작업 토큰만): 파일 하나(rev 없으면 마지막 버전)의 글. 휴지통의 파일 · 휴지통 폴더 안은 404.
   * 문서는 md, 글자 파일은 480KB까지 그 글, 나머지는 정보만
   */
  async read(actor: Actor, req: FileContentInput): Promise<DriveReadView> {
    const spaceId = AgentActor.require(actor).spaceId;
    const row = await this.fileRow(spaceId, req.id);
    if (row.deleted_at !== null) throw new NotFound('파일을 찾을 수 없어요');
    if (row.folder_id !== null) DrivePolicy.aliveIds(await this.chain(spaceId, row.folder_id));
    const revision = await this.row(fileRevisions, {
      file_id: row.id,
      revision: req.revision ?? row.revision,
    });
    if (!revision) throw new NotFound('버전을 찾을 수 없어요');
    const file = DriveQuery.fileView(row);
    if (revision.blob_hash === null)
      return new DriveReadView(file, revision, revision.body_md ?? '', null);
    if (!DrivePolicy.isText(revision.mime))
      return new DriveReadView(file, revision, null, 'not_text');
    if (revision.size_bytes > DrivePolicy.DOC_MAX)
      return new DriveReadView(file, revision, null, 'too_large');
    return new DriveReadView(file, revision, await this.textOf(revision), null);
  }

  /**
   * 허브로 내려보낼 파일 버전 (H3b hub_file_offer, 작업 토큰만). drive_read와 같이 휴지통 · 휴지통 폴더 안은 404
   */
  async blobOf(actor: Actor, req: FileContentInput): Promise<DriveBlobView> {
    const spaceId = AgentActor.require(actor).spaceId;
    const row = await this.fileRow(spaceId, req.id);
    if (row.deleted_at !== null) throw new NotFound('파일을 찾을 수 없어요');
    if (row.folder_id !== null) DrivePolicy.aliveIds(await this.chain(spaceId, row.folder_id));
    const revision = await this.row(fileRevisions, {
      file_id: row.id,
      revision: req.revision ?? row.revision,
    });
    if (!revision) throw new NotFound('버전을 찾을 수 없어요');
    return new DriveBlobView(
      revision,
      DrivePolicy.docFileName(revision.name),
      `${DrivePolicy.DOC_MIME}; charset=utf-8`,
    );
  }

  /** 글자 파일 버전의 내용 (크기는 부른 쪽이 보았다) */
  private async textOf(revision: FileRevisionRow): Promise<string> {
    const parts: Buffer[] = [];
    for await (const chunk of await this.blobs.open(revision.blob_hash as string))
      parts.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(parts).toString('utf8');
  }

  private async listIn(spaceId: string, req: DriveListInput): Promise<DriveListView> {
    let folderId = req.folderId;
    if (req.projectId !== null) {
      const found = await this.row(folders, {
        space_id: spaceId,
        project_id: req.projectId,
        deleted_at: null,
      });
      if (!found) return new DriveListView(null, [], [], [], true);
      folderId = found.id;
    }
    const path = folderId === null ? [] : await this.chain(spaceId, folderId);
    if (folderId !== null) DrivePolicy.aliveIds(path);
    const [childFolders, childFiles] = await Promise.all([
      this.rows(
        folders,
        { space_id: spaceId, parent_id: folderId, deleted_at: null },
        { order: ['name'] },
      ),
      this.rows(
        files,
        { space_id: spaceId, folder_id: folderId, deleted_at: null },
        { order: ['name'] },
      ),
    ]);
    return new DriveListView(
      path.at(-1) ?? null,
      path,
      childFolders.map((f) => new DriveFolderView(f)),
      childFiles.map((f) => DriveQuery.fileView(f)),
      false,
    );
  }

  /** 보이는 폴더 모두 (맨 위부터 살아 있는 것만 따라 내려간다)와 쓴 양 · 한도 · 파일 하나의 한도 */
  async tree(actor: Actor): Promise<DriveTreeView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<FolderRow[]>`
      WITH RECURSIVE down AS (
        SELECT f.* FROM drive.folders f
         WHERE f.space_id = ${spaceId} AND f.parent_id IS NULL AND f.deleted_at IS NULL
        UNION ALL
        SELECT c.* FROM drive.folders c JOIN down ON c.parent_id = down.id WHERE c.deleted_at IS NULL
      )
      SELECT * FROM down ORDER BY lower(name), id`;
    const [used] = await this.sql<{ bytes: string | null }[]>`
      SELECT sum(r.size_bytes) AS bytes FROM drive.file_revisions r
        JOIN drive.files f ON f.id = r.file_id
       WHERE f.space_id = ${spaceId} AND r.blob_hash IS NOT NULL AND r.made_by <> 'mirror'`;
    return new DriveTreeView(
      rows.map((f) => new DriveFolderView(f)),
      Number(used?.bytes ?? 0),
      this.policy.maxBytes,
      DrivePolicy.FILE_MAX,
    );
  }

  /** 휴지통에 보낸 폴더 · 파일 (보낸 순서, 새것부터 200개씩) */
  async trash(actor: Actor): Promise<DriveTrashView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const how = { order: ['deleted_at desc' as const], limit: DriveQuery.TRASH_MAX };
    const [trashedFolders, trashedFiles] = await Promise.all([
      this.rows(folders, { space_id: spaceId, deleted_at: Rule.set }, how),
      this.rows(files, { space_id: spaceId, deleted_at: Rule.set }, how),
    ]);
    return new DriveTrashView(
      trashedFolders.map((f) => new DriveFolderView(f)),
      trashedFiles.map((f) => DriveQuery.fileView(f)),
    );
  }

  /** 파일 하나와 모든 버전 (휴지통 것도 본다: 휴지통 화면에서 연다) */
  async file(actor: Actor, req: FileContentInput): Promise<DriveFileDetailView> {
    actor.assertOwner();
    const row = await this.fileRow(actor.requireSpace(), req.id);
    const revisions = await this.rows(
      fileRevisions,
      { file_id: row.id },
      { order: ['revision desc'] },
    );
    return new DriveFileDetailView(
      DriveQuery.fileView(row),
      revisions.map((r) => new DriveRevisionView(r)),
    );
  }

  /** 문서와 마지막 버전의 본문 (D2, 편집기가 처음 채울 것). 문서가 아니면 422 not_doc */
  async doc(actor: Actor, req: FileContentInput): Promise<DriveDocView> {
    actor.assertOwner();
    const row = await this.fileRow(actor.requireSpace(), req.id);
    if (row.kind !== 'doc') throw new RuleViolation('문서가 아니에요').because('not_doc');
    const revision = await this.row(fileRevisions, { file_id: row.id, revision: row.revision });
    if (!revision) throw new NotFound('버전을 찾을 수 없어요');
    return new DriveDocView(DriveQuery.fileView(row), revision.body_md ?? '', revision.revision);
  }

  /** 파일의 내용 (rev 없으면 마지막 버전). 미리 보기는 그림 · PDF · 영상만, 문서는 .md로 내려받는다 */
  async content(actor: Actor, req: FileContentInput): Promise<DriveContent> {
    actor.assertOwner();
    const row = await this.fileRow(actor.requireSpace(), req.id);
    const revision = await this.row(fileRevisions, {
      file_id: row.id,
      revision: req.revision ?? row.revision,
    });
    if (!revision) throw new NotFound('버전을 찾을 수 없어요');
    if (req.inline && !DrivePolicy.canInline(revision.mime))
      throw new RuleViolation('미리 볼 수 없는 형식이에요. 내려받아 주세요');
    if (revision.blob_hash === null) {
      const md = Buffer.from(revision.body_md ?? '', 'utf8');
      return new DriveContent(
        DrivePolicy.docFileName(revision.name),
        `${DrivePolicy.DOC_MIME}; charset=utf-8`,
        md.byteLength,
        Readable.from([md]),
        false,
      );
    }
    const stream = await this.blobs.open(revision.blob_hash);
    return new DriveContent(revision.name, revision.mime, revision.size_bytes, stream, req.inline);
  }

  /** hashes 가운데 파일 버전이 가리키는 것 (BlobStore.registerUse) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql`
      SELECT DISTINCT blob_hash AS hash FROM drive.file_revisions
       WHERE blob_hash = ANY(${hashes as string[]}::text[])`;
    return rows.map((row) => String(row.hash));
  }

  /** 같이 쓰기로 열 수 있는 문서인가: 주인만, 휴지통이 아닌 문서이고 위 폴더도 모두 살아 있어야 한다 (아니면 404) */
  async assertOpenDoc(actor: Actor, fileId: string): Promise<string> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const row = await this.fileRow(spaceId, fileId);
    if (row.kind !== 'doc' || row.deleted_at !== null) throw new NotFound('문서를 찾을 수 없어요');
    if (row.folder_id !== null) DrivePolicy.aliveIds(await this.chain(spaceId, row.folder_id));
    return spaceId;
  }

  private async fileRow(spaceId: string, id: string): Promise<FileRow> {
    const row = await this.row(files, { space_id: spaceId, id });
    if (!row) throw new NotFound('파일을 찾을 수 없어요');
    return row;
  }

  /** 맨 위부터 그 폴더까지 (휴지통 것도) */
  private chain(spaceId: string, folderId: string): Promise<FolderRow[]> {
    return this.sql<FolderRow[]>`
      WITH RECURSIVE up AS (
        SELECT f.*, 0 AS depth FROM drive.folders f WHERE f.id = ${folderId} AND f.space_id = ${spaceId}
        UNION ALL
        SELECT p.*, up.depth + 1 FROM drive.folders p JOIN up ON p.id = up.parent_id
      )
      SELECT * FROM up ORDER BY depth DESC`;
  }

  private static fileView(row: FileRow): DriveFileView {
    return new DriveFileView(row, DrivePolicy.canInline(row.mime));
  }
}
