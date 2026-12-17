import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  type Blob,
  BlobStore,
  Conflict,
  Database,
  EntityService,
  FileSniff,
  NotFound,
  Notices,
  RuleViolation,
  type Sql,
  TooLarge,
  type VersionInput,
} from '../../platform';
import { DriveNotices } from '../drive-notices';
import type {
  AdoptFileInput,
  CreateDocInput,
  EditPlaceInput,
  PutDocInput,
  ReviseFileInput,
  SaveDocInput,
  UploadFileInput,
} from './drive.input';
import { DrivePolicy } from './drive.policy';
import type { DriveFileView } from './drive.view';
import { type DriveEditor, DriveFile } from './drive-file';
import { DriveFileRepository } from './drive-file.repository';
import { DriveFolderRepository } from './drive-folder.repository';

// 파일 쓰기 (파일 D1, 2026-12-11). 관리자만. 올리기는 트랜잭션 밖에서 흘려 저장하고(BlobStore.saveStream),
// 짧은 트랜잭션의 공간 잠금 안에서 자리 · 이름 겹침 · 한도를 본 뒤 줄과 버전을 남긴다.
// 줄을 만들지 못한 파일은 아무도 쓰지 않는 파일로 남아 BlobSweepJob이 지운다. 문서(D2)는 본문을 버전 줄에 쌓는다.
// MCP drive_put(D4)은 에이전트가 문서를 만들거나 Moda가 만든 문서에 버전을 더한다 (같은 엔티티 규칙, 편집자 DriveFile.moda)
@Injectable()
export class DriveFileService extends EntityService<DriveFile> {
  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly policy: DrivePolicy,
  ) {
    super(db);
  }

  protected store(tx: Sql): DriveFileRepository {
    return new DriveFileRepository(tx);
  }

  /** 새 파일. 같은 requestId는 처음 것 (이름 · 자리 · 내용이 다르면 409). 같은 폴더의 같은 이름은 409 name_taken */
  async upload(
    actor: Actor,
    req: UploadFileInput,
    body: AsyncIterable<Uint8Array>,
    contentLength: number | null,
  ): Promise<DriveFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const name = DrivePolicy.nameOf(req.name);
    const [blob, sniffed] = await this.receive(body, contentLength);
    const freeBytes = await this.blobs.freeBytes();
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const sent = await repo.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertResent(req.folderId, name, blob.hash);
        return sent.view();
      }
      if (req.folderId !== null) DrivePolicy.aliveIds(await folders.chain(spaceId, req.folderId));
      await this.assertFree(repo, spaceId, req.folderId, name, null);
      this.policy.assertRoom(await repo.usedBytes(spaceId), freeBytes + blob.size, blob.size);
      const now = new Date();
      const mime = DrivePolicy.mimeOf(name, sniffed);
      const file = DriveFile.upload(spaceId, req.requestId, req.folderId, name, blob, mime, now);
      await repo.keep(file, DriveFile.OWNER, now);
      return file.view();
    });
  }

  /** 빈 문서 (D2). 같은 requestId는 처음 것, 같은 폴더의 같은 이름은 409 name_taken */
  createDoc(actor: Actor, req: CreateDocInput): Promise<DriveFileView> {
    actor.assertOwner();
    const doc = { name: req.name, body: '', note: null };
    return this.openDoc(
      actor.requireSpace(),
      req.requestId,
      req.folderId,
      null,
      doc,
      DriveFile.OWNER,
    );
  }

  /**
   * MCP drive_put (D4): file_id가 없으면 새 문서(관리자에게 기록 한 줄), 있으면 그 문서에 새 버전(base_version).
   * 관리자가 만든 문서는 403 owner_file. 지우기 · 옮기기는 없다 (사람만)
   */
  put(actor: Actor, req: PutDocInput): Promise<DriveFileView> {
    const agent = AgentActor.require(actor);
    const editor = DriveFile.moda(agent.taskId);
    if (req.target === null) {
      const doc = { name: req.name ?? '', body: req.body, note: req.note };
      const { folderId, projectId } = req.place;
      return this.openDoc(agent.spaceId, req.requestId, folderId, projectId, doc, editor);
    }
    return this.write(agent.spaceId, req.target, editor, async (repo, _folders, file) =>
      file.saveDoc(req.body, req.note, new Date(), editor, await repo.firstMaker(file.id)),
    );
  }

  /**
   * 허브에서 받은 파일을 Moda의 파일로 남긴다 (H3b MCP hub_file_keep, hub 모듈이 부른다). 파일은 이미 BlobStore에 있다.
   * drive_put처럼 승인 없이: 작업 토큰만, 자리는 폴더나 프로젝트의 폴더, 같은 트랜잭션에서 기록 알림 한 줄.
   * 같은 requestId는 처음 것 (자리 · 이름 · 내용이 다르면 409)
   */
  async adopt(actor: Actor, req: AdoptFileInput): Promise<DriveFileView> {
    const agent = AgentActor.require(actor);
    const spaceId = agent.spaceId;
    const editor = DriveFile.moda(agent.taskId);
    const name = DrivePolicy.nameOf(req.name);
    const freeBytes = await this.blobs.freeBytes();
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const { folderId, projectId } = req.place;
      const place =
        projectId === null ? folderId : await this.projectFolder(folders, spaceId, projectId);
      const sent = await repo.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertResent(place, name, req.blob.hash);
        return sent.view();
      }
      if (place !== null) DrivePolicy.aliveIds(await folders.chain(spaceId, place));
      await this.assertFree(repo, spaceId, place, name, null);
      this.policy.assertRoom(
        await repo.usedBytes(spaceId),
        freeBytes + req.blob.size,
        req.blob.size,
      );
      const now = new Date();
      const sniffed = req.blob.mime === DrivePolicy.OCTET ? null : req.blob.mime;
      const mime = DrivePolicy.mimeOf(name, sniffed);
      const file = DriveFile.upload(spaceId, req.requestId, place, name, req.blob, mime, now);
      await repo.keep(file, editor, now);
      const view = file.view();
      await new Notices(tx).post(DriveNotices.madeByModa(spaceId, view));
      return view;
    });
  }

  /** 새 문서 하나 (자리는 폴더 또는 프로젝트의 폴더). Moda가 만들면 같은 트랜잭션에서 기록 알림 */
  private openDoc(
    spaceId: string,
    requestId: string,
    folderId: string | null,
    projectId: string | null,
    doc: { name: string; body: string; note: string | null },
    editor: DriveEditor,
  ): Promise<DriveFileView> {
    const name = DrivePolicy.nameOf(doc.name);
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const place =
        projectId === null ? folderId : await this.projectFolder(folders, spaceId, projectId);
      const sent = await repo.sent(spaceId, requestId);
      if (sent) {
        sent.assertResentDoc(place, name);
        return sent.view();
      }
      if (place !== null) DrivePolicy.aliveIds(await folders.chain(spaceId, place));
      await this.assertFree(repo, spaceId, place, name, null);
      const now = new Date();
      const file = DriveFile.write(spaceId, requestId, place, name, now, doc.body, doc.note);
      await repo.keep(file, editor, now);
      const view = file.view();
      if (editor.by === 'moda') await new Notices(tx).post(DriveNotices.madeByModa(spaceId, view));
      return view;
    });
  }

  /** 프로젝트의 살아 있는 폴더. 없으면 404 no_project_folder (Moda는 폴더를 만들지 않는다) */
  private async projectFolder(
    folders: DriveFolderRepository,
    spaceId: string,
    projectId: string,
  ): Promise<string> {
    const found = await folders.ofProject(spaceId, projectId);
    if (!found) throw new NotFound('프로젝트 폴더가 없어요').because('no_project_folder');
    return found.id;
  }

  /** 문서의 새 버전 (본 version, D2 "버전 저장") */
  saveDoc(actor: Actor, req: SaveDocInput): Promise<DriveFileView> {
    actor.assertOwner();
    return this.write(actor.requireSpace(), req, DriveFile.OWNER, async (_repo, _folders, file) =>
      file.saveDoc(req.body, req.note, new Date()),
    );
  }

  /** 새 버전 (본 version). 이름은 그대로 */
  async revise(
    actor: Actor,
    req: ReviseFileInput,
    body: AsyncIterable<Uint8Array>,
    contentLength: number | null,
  ): Promise<DriveFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [blob, sniffed] = await this.receive(body, contentLength);
    const freeBytes = await this.blobs.freeBytes();
    return this.write(spaceId, req, DriveFile.OWNER, async (repo, _folders, file) => {
      this.policy.assertRoom(await repo.usedBytes(spaceId), freeBytes + blob.size, blob.size);
      file.addRevision(blob, DrivePolicy.mimeOf(file.name, sniffed), new Date());
    });
  }

  /** 이름 · 폴더를 바꾼다 (본 version) */
  edit(actor: Actor, req: EditPlaceInput): Promise<DriveFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.write(spaceId, req, DriveFile.OWNER, async (repo, folders, file) => {
      const folderId = req.placeId === undefined ? file.folderId : req.placeId;
      if (folderId !== null && folderId !== file.folderId)
        DrivePolicy.aliveIds(await folders.chain(spaceId, folderId));
      file.edit({ name: req.name, folderId }, new Date());
      await this.assertFree(repo, spaceId, file.folderId, file.name, file.id);
    });
  }

  /** 휴지통으로 (되살릴 수 있다) */
  trash(actor: Actor, req: VersionInput): Promise<DriveFileView> {
    actor.assertOwner();
    return this.write(actor.requireSpace(), req, DriveFile.OWNER, async (_repo, _folders, file) =>
      file.trash(new Date()),
    );
  }

  /** 되살린다. 폴더가 휴지통에 있으면 404, 같은 이름이 생겼으면 409 name_taken */
  untrash(actor: Actor, req: VersionInput): Promise<DriveFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.write(spaceId, req, DriveFile.OWNER, async (repo, folders, file) => {
      if (file.folderId !== null) DrivePolicy.aliveIds(await folders.chain(spaceId, file.folderId));
      file.untrash(new Date());
      await this.assertFree(repo, spaceId, file.folderId, file.name, file.id);
    });
  }

  /**
   * 트랜잭션 밖에서 받아 저장한다. 크기는 받기 전(Content-Length)과 받으며 본다.
   * 앞부분으로 알아본 형식을 함께 돌려준다 (파일 이름과 합쳐 저장할 형식은 트랜잭션 안에서 정한다)
   */
  private async receive(
    body: AsyncIterable<Uint8Array>,
    contentLength: number | null,
  ): Promise<[Blob, string | null]> {
    if (contentLength !== null && contentLength > DrivePolicy.FILE_MAX)
      throw new TooLarge(`파일 하나는 ${DrivePolicy.FILE_MAX / 1024 / 1024}MB까지예요`);
    let sniffed: string | null = null;
    const blob = await this.blobs.saveStream(body, DrivePolicy.FILE_MAX, (head) => {
      sniffed = FileSniff.mimeOf(head);
      return sniffed ?? DrivePolicy.OCTET;
    });
    if (blob.size === 0) throw new RuleViolation('빈 파일이에요').because('empty_file');
    return [blob, sniffed];
  }

  /** 권한을 본 뒤에만 부른다 */
  private write(
    spaceId: string,
    target: { id: string; version: number },
    editor: DriveEditor,
    apply: (
      repo: DriveFileRepository,
      folders: DriveFolderRepository,
      file: DriveFile,
    ) => Promise<void>,
  ): Promise<DriveFileView> {
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const file = await repo.lock(spaceId, target.id);
      file.assertVersion(target.version);
      await apply(repo, folders, file);
      await repo.keep(file, editor, new Date());
      return file.view();
    });
  }

  private async assertFree(
    repo: DriveFileRepository,
    spaceId: string,
    folderId: string | null,
    name: string,
    exceptId: string | null,
  ): Promise<void> {
    if (await repo.nameTaken(spaceId, folderId, name, exceptId))
      throw new Conflict(`같은 이름의 파일이 있어요: ${name}`).because('name_taken');
  }
}
