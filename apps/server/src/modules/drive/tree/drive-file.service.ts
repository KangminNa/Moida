import { Injectable } from '@nestjs/common';
import {
  type Actor,
  type Blob,
  BlobStore,
  Conflict,
  Database,
  EntityService,
  FileSniff,
  RuleViolation,
  type Sql,
  TooLarge,
  type VersionInput,
} from '../../platform';
import type {
  CreateDocInput,
  EditPlaceInput,
  ReviseFileInput,
  SaveDocInput,
  UploadFileInput,
} from './drive.input';
import { DrivePolicy } from './drive.policy';
import type { DriveFileView } from './drive.view';
import { DriveFile } from './drive-file';
import { DriveFileRepository } from './drive-file.repository';
import { DriveFolderRepository } from './drive-folder.repository';

// 파일 쓰기 (파일 D1, 2026-12-11). 관리자만. 올리기는 트랜잭션 밖에서 흘려 저장하고(BlobStore.saveStream),
// 짧은 트랜잭션의 공간 잠금 안에서 자리 · 이름 겹침 · 한도를 본 뒤 줄과 버전을 남긴다.
// 줄을 만들지 못한 파일은 아무도 쓰지 않는 파일로 남아 BlobSweepJob이 지운다. 문서(D2)는 본문을 버전 줄에 쌓는다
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
    const spaceId = actor.requireSpace();
    const name = DrivePolicy.nameOf(req.name);
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const sent = await repo.sent(spaceId, req.requestId);
      if (sent) {
        sent.assertResentDoc(req.folderId, name);
        return sent.view();
      }
      if (req.folderId !== null) DrivePolicy.aliveIds(await folders.chain(spaceId, req.folderId));
      await this.assertFree(repo, spaceId, req.folderId, name, null);
      const now = new Date();
      const file = DriveFile.write(spaceId, req.requestId, req.folderId, name, now);
      await repo.keep(file, DriveFile.OWNER, now);
      return file.view();
    });
  }

  /** 문서의 새 버전 (본 version, D2 "버전 저장") */
  saveDoc(actor: Actor, req: SaveDocInput): Promise<DriveFileView> {
    return this.write(actor, req, async (_repo, _folders, file) =>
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
    return this.write(actor, req, async (repo, _folders, file) => {
      this.policy.assertRoom(await repo.usedBytes(spaceId), freeBytes + blob.size, blob.size);
      file.addRevision(blob, DrivePolicy.mimeOf(file.name, sniffed), new Date());
    });
  }

  /** 이름 · 폴더를 바꾼다 (본 version) */
  edit(actor: Actor, req: EditPlaceInput): Promise<DriveFileView> {
    return this.write(actor, req, async (repo, folders, file) => {
      const spaceId = actor.requireSpace();
      const folderId = req.placeId === undefined ? file.folderId : req.placeId;
      if (folderId !== null && folderId !== file.folderId)
        DrivePolicy.aliveIds(await folders.chain(spaceId, folderId));
      file.edit({ name: req.name, folderId }, new Date());
      await this.assertFree(repo, spaceId, file.folderId, file.name, file.id);
    });
  }

  /** 휴지통으로 (되살릴 수 있다) */
  trash(actor: Actor, req: VersionInput): Promise<DriveFileView> {
    return this.write(actor, req, async (_repo, _folders, file) => file.trash(new Date()));
  }

  /** 되살린다. 폴더가 휴지통에 있으면 404, 같은 이름이 생겼으면 409 name_taken */
  untrash(actor: Actor, req: VersionInput): Promise<DriveFileView> {
    return this.write(actor, req, async (repo, folders, file) => {
      const spaceId = actor.requireSpace();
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

  private write(
    actor: Actor,
    target: { id: string; version: number },
    apply: (
      repo: DriveFileRepository,
      folders: DriveFolderRepository,
      file: DriveFile,
    ) => Promise<void>,
  ): Promise<DriveFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const repo = this.store(tx);
      const folders = new DriveFolderRepository(tx);
      await folders.lockSpace(spaceId);
      const file = await repo.lock(spaceId, target.id);
      file.assertVersion(target.version);
      await apply(repo, folders, file);
      await repo.keep(file, DriveFile.OWNER, new Date());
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
