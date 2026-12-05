import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Conflict,
  Database,
  ExternalFailure,
  FileSniff,
  Idempotency,
  NotFound,
} from '../../platform';
import { type PenpotFile, PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import { Item } from './item';
import type { PenpotImportInput } from './item.input';
import { ItemQuery } from './item.query';
import { ItemRepository } from './item.repository';
import { type ItemView, PenpotFileListView } from './item.view';
import { ItemFiles } from './item-files.policy';

/** 받은 파일 하나 (platform.blobs) */
type Kept = { hash: string; mime: string; size: number };

// Penpot 파일을 Moida 판으로 (W2d, docs/작업장.md 13.8): 디자인 작업의 Penpot 프로젝트 파일을 누를 때 가져온다.
// Penpot 호출과 받기는 트랜잭션 밖, 결과물 잠금 안에서 한도와 같은 revn을 다시 본다 (ItemService.keep과 같은 모양).
// 결과물 묶음의 쓰기라 item/에 둔다 (ItemService가 300줄에 닿아 나눴다)
@Injectable()
export class PenpotImportService extends BaseService {
  private static readonly IMPORT = 'room_penpot_import';
  private static readonly PREVIEWS = new Set([FileSniff.PNG, FileSniff.JPEG, FileSniff.WEBP]);

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
    private readonly items: ItemQuery,
    private readonly access: PenpotQuery,
    private readonly penpot: PenpotGateway,
  ) {
    super(db);
  }

  /** 프로젝트의 파일들과 이미 가져온 결과물 · 마지막 revn (보기 권한 이상) */
  async files(actor: Actor, roomId: string): Promise<PenpotFileListView> {
    const seat = await this.rooms.seat(actor, roomId, false);
    const { token, projectId } = await this.access.access(actor, seat.room);
    const files = await this.penpot.files(token, projectId);
    return new PenpotFileListView(files, await this.items.penpotItems(actor, roomId));
  }

  /** 파일 하나를 새 판으로 (고칠 권한 이상). 마지막 판과 revn이 같으면 409 penpot_same */
  async import(actor: Actor, roomId: string, req: PenpotImportInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    seat.assertMay('edit');
    const spaceId = seat.room.space_id;
    const done = await this.transaction((tx) =>
      new Idempotency(tx, spaceId, req.requestId, PenpotImportService.IMPORT).peek(),
    );
    if (done) return this.items.detail(actor, String(done.itemId));
    const { token, projectId } = await this.access.access(actor, seat.room);
    const file = (await this.penpot.files(token, projectId)).find((f) => f.id === req.fileId);
    if (!file) throw new NotFound('이 작업의 Penpot 파일이 아니에요');
    const known = (await this.items.penpotItems(actor, roomId)).get(file.id);
    if (known && known.lastRevn === file.revn) PenpotImportService.same();
    const source = await this.blobs.saveStream(
      await this.penpot.exportFile(token, file.id),
      ItemFiles.PENPOT_MAX,
      () => 'application/octet-stream',
    );
    if (source.size === 0) throw new ExternalFailure('Penpot이 빈 파일을 줬어요');
    const preview = await this.preview(token, file);
    const free = await this.blobs.freeBytes();
    const id = await this.keep(seat, file, source, preview, req, free);
    return this.items.detail(actor, id);
  }

  /** 썸네일 (없거나 그림이 아니면 null: 묶음만 쌓는다) */
  private async preview(token: string, file: PenpotFile): Promise<Kept | null> {
    if (!file.thumbnailId) return null;
    try {
      const kept = await this.blobs.saveStream(
        await this.penpot.thumbnail(token, file.thumbnailId),
        ItemFiles.FILE_MAX,
        (head) => FileSniff.mimeOf(head) ?? 'application/octet-stream',
      );
      return PenpotImportService.PREVIEWS.has(kept.mime) ? kept : null;
    } catch {
      return null;
    }
  }

  private keep(
    seat: RoomSeat,
    file: PenpotFile,
    source: Kept,
    preview: Kept | null,
    req: PenpotImportInput,
    free: number,
  ): Promise<string> {
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, PenpotImportService.IMPORT);
      const before = await once.previous();
      if (before) return String(before.itemId);
      const repo = new ItemRepository(tx);
      await repo.lockFiles(seat.room.id, seat.member);
      const member = seat.member === null ? null : await repo.memberBytes(seat.member);
      const size = source.size + (preview?.size ?? 0);
      ItemFiles.assertRoom(await repo.roomBytes(seat.room.id), member, size, free);
      const now = new Date();
      const found = await repo.lockPenpot(seat.room.id, file.id);
      if (found && (await repo.lastRevn(found.id)) === file.revn) PenpotImportService.same();
      const item =
        found ??
        Item.open(
          { spaceId, roomId: seat.room.id, kind: 'penpot', penpotFileId: file.id },
          file.name.slice(0, ItemFiles.NAME_MAX),
          seat.by,
          now,
        );
      const n = found ? await repo.nextN(item.id) : 1;
      item.snapshot(n, file, source, preview, seat.by, req.note, now);
      await repo.save(item);
      await once.remember({ itemId: item.id });
      return item.id;
    });
  }

  private static same(): never {
    throw new Conflict('이미 가져온 버전이에요').because('penpot_same');
  }
}
