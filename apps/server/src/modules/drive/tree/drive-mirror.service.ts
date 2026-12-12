import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Blob, Database, type Sql } from '../../platform';
import { DriveFile } from './drive-file';
import { DriveFileRepository } from './drive-file.repository';
import { DriveFolderRepository } from './drive-folder.repository';
import type { MirrorInput } from './drive-mirror.input';
import { FileSource } from './file-source';
import { FileSourceRepository } from './file-source.repository';
import { MirrorPlace } from './mirror-place.policy';
import { ProjectFolders } from './project-folder.policy';

// 프로젝트 파일로 비추기 (F2, 2026-12-12): 프로젝트에 묶인 결과물 · 작업 결과물 버전을 그 프로젝트 폴더의 파일로.
// 내용은 복사하지 않는다(같은 해시 · 글은 문서 버전). 원본 하나 = 파일 하나, 원본의 새 버전이면 그 파일에 새 버전.
// 관리자가 그 파일에 버전을 올렸거나 파일을 휴지통에 보냈으면 그대로 둔다 (원칙 3). 프로젝트 폴더가 없으면(휴지통) 만들지 않는다.
// 이벤트가 두 번 와도 원본 버전 번호(last_n)로 한 번만
@Injectable()
export class DriveMirrorService extends BaseService {
  constructor(db: Database) {
    super(db);
  }

  mirror(actor: Actor, spaceId: string, req: MirrorInput): Promise<void> {
    actor.assertOwnerOrSystem();
    if (req.blobHash === null && req.body === null) return Promise.resolve();
    return this.transaction(async (tx) => {
      const now = new Date();
      await new DriveFolderRepository(tx).lockSpace(spaceId);
      const sources = new FileSourceRepository(tx);
      const source = await sources.lockOf(spaceId, req.source, req.sourceId);
      if (source) await this.extend(tx, spaceId, source, req, now);
      else await this.start(tx, spaceId, req, now);
    });
  }

  /** 처음: 하위 폴더(없으면 프로젝트 폴더 맨 위)에 새 파일 + 원본 줄 */
  private async start(tx: Sql, spaceId: string, req: MirrorInput, now: Date): Promise<void> {
    const folderId = await this.placeOf(new DriveFolderRepository(tx), spaceId, req);
    if (folderId === null) return;
    const files = new DriveFileRepository(tx);
    const name = await this.freeName(files, spaceId, folderId, req);
    if (name === null) return;
    const requestId = `mirror:${req.source}:${req.sourceId}`;
    if (await files.sent(spaceId, requestId)) return;
    const file = req.doc
      ? DriveFile.write(spaceId, requestId, folderId, name, now, req.body ?? '')
      : DriveFile.upload(spaceId, requestId, folderId, name, this.blobOf(req), req.mime ?? '', now);
    await files.keep(file, DriveFile.MIRROR, now);
    await new FileSourceRepository(tx).save(
      FileSource.open(spaceId, file.id, req.source, req.sourceId, req.n, now),
    );
  }

  /** 원본의 새 버전: 관리자가 손대지 않았으면 그 파일에 새 버전 */
  private async extend(
    tx: Sql,
    spaceId: string,
    source: FileSource,
    req: MirrorInput,
    now: Date,
  ): Promise<void> {
    if (!source.wants(req.n)) return;
    const files = new DriveFileRepository(tx);
    const sources = new FileSourceRepository(tx);
    const file = await files.lock(spaceId, source.fileId);
    if (file.trashed || (await sources.lastMaker(file.id)) === 'owner') {
      source.detach(now);
      await sources.save(source);
      return;
    }
    if (req.doc) file.saveDoc(req.body ?? '', null, now, DriveFile.MIRROR, 'mirror');
    else file.addRevision(this.blobOf(req), req.mime ?? '', now);
    await files.keep(file, DriveFile.MIRROR, now);
    source.advance(req.n, now);
    await sources.save(source);
  }

  /** 자리: 살아 있는 하위 폴더, 없으면 프로젝트 폴더 맨 위, 프로젝트 폴더가 없으면 null */
  private async placeOf(
    folders: DriveFolderRepository,
    spaceId: string,
    req: MirrorInput,
  ): Promise<string | null> {
    const top = await folders.ofProject(spaceId, req.projectId);
    if (!top) return null;
    const key = MirrorPlace.keyOf(req.source, req.kind, req.mime ?? '');
    const sub = await folders.sent(spaceId, ProjectFolders.requestOf(req.projectId, key));
    return sub && !sub.trashed && sub.parentId === top.id ? sub.id : top.id;
  }

  private async freeName(
    files: DriveFileRepository,
    spaceId: string,
    folderId: string,
    req: MirrorInput,
  ): Promise<string | null> {
    const first =
      req.source === 'output' ? req.title : MirrorPlace.nameOf(req.title, req.mime, req.doc);
    for (const name of MirrorPlace.candidates(first))
      if (!(await files.nameTaken(spaceId, folderId, name, null))) return name;
    return null;
  }

  private blobOf(req: MirrorInput): Blob {
    return new Blob(req.blobHash ?? '', req.mime ?? '', req.sizeBytes);
  }
}
