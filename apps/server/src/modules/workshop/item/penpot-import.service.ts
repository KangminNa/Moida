import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Conflict,
  Database,
  ExternalFailure,
  FileSniff,
  Forbidden,
  Idempotency,
  NotFound,
  RoomKeyActor,
  RuleViolation,
} from '../../platform';
import { DesignFileRepository } from '../design/design.repository';
import { DesignFile } from '../design/design-file';
import { ModaBrowserGateway } from '../penpot/moda-browser.gateway';
import { type PenpotFile, PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import { Item } from './item';
import type { PenpotApplyInput, PenpotImportInput } from './item.input';
import { ItemQuery } from './item.query';
import { ItemRepository } from './item.repository';
import { type ItemView, PenpotFileListView } from './item.view';
import { ItemFiles } from './item-files.policy';
import { PenpotItemQuery } from './penpot-item.query';

/** 받은 파일 하나 (platform.blobs) */
type Kept = { hash: string; mime: string; size: number };

// Penpot 파일을 Moida 판으로 (W2d, docs/작업장.md 13.8): 디자인 작업의 Penpot 프로젝트 파일을 누를 때 가져온다.
// Penpot 호출과 받기는 트랜잭션 밖, 결과물 잠금 안에서 한도와 같은 revn을 다시 본다 (ItemService.keep과 같은 모양).
// 결과물 묶음의 쓰기라 item/에 둔다 (ItemService가 300줄에 닿아 나눴다).
// AI 사본을 본 파일로 적용(K2c, docs/작업장.md 19.4)도 여기: Penpot에는 합치기가 없어 두 파일의 이름을 맞바꾸고 결과물이 사본을 가리킨다
@Injectable()
export class PenpotImportService extends BaseService {
  private static readonly IMPORT = 'room_penpot_import';
  private static readonly APPLY = 'room_penpot_apply';
  /** 적용 앞에 원본을 남기는 판 (같은 requestId, 다른 열쇠) */
  private static readonly APPLY_BASE = 'room_penpot_apply_base';
  private static readonly PREVIEWS = new Set([FileSniff.PNG, FileSniff.JPEG, FileSniff.WEBP]);

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
    private readonly items: ItemQuery,
    private readonly penpotItems: PenpotItemQuery,
    private readonly access: PenpotQuery,
    private readonly penpot: PenpotGateway,
    private readonly browser: ModaBrowserGateway,
  ) {
    super(db);
  }

  /** 프로젝트의 파일들과 이미 가져온 결과물 · 마지막 revn (보기 권한 이상) */
  async files(actor: Actor, roomId: string): Promise<PenpotFileListView> {
    const seat = await this.rooms.seat(actor, roomId, false);
    const { token, projectId } = await this.access.access(actor, seat.room);
    const files = await this.penpot.files(token, projectId);
    return new PenpotFileListView(files, await this.penpotItems.of(actor, roomId));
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
    const known = (await this.penpotItems.of(actor, roomId)).get(file.id);
    if (known && known.lastRevn === file.revn) PenpotImportService.same();
    const kept = await this.take(token, file);
    const free = await this.blobs.freeBytes();
    const id = await this.keep(
      seat,
      file,
      kept,
      [req.requestId, PenpotImportService.IMPORT],
      req.note,
      free,
    );
    return this.items.detail(actor, id);
  }

  /**
   * AI 사본을 본 파일로 (K2c): 사람(관리자 · 고칠 권한 이상인 회원)만. 원본을 판으로 남기고(revn이 같으면 건너뜀),
   * 원본은 "· 이전 (날짜)", 사본은 원본 이름으로 바꾼 뒤 사본을 새 판("AI 제안 적용")으로 쌓는다.
   * Penpot 호출은 Moda 탭 줄 안에서 하고, 마지막 저장이 실패하면 이름을 되돌린다
   */
  async apply(actor: Actor, req: PenpotApplyInput): Promise<ItemView> {
    if (actor.kind !== 'owner' && (actor.kind !== 'member' || actor instanceof RoomKeyActor))
      throw new Forbidden('member', '사람만 본 파일로 적용해요');
    const seat = await this.rooms.seat(actor, await this.items.roomOf(actor, req.id), true);
    seat.assertMay('edit');
    const spaceId = seat.room.space_id;
    const start = await this.transaction(async (tx) => {
      if (await new Idempotency(tx, spaceId, req.requestId, PenpotImportService.APPLY).peek())
        return null;
      const item = await new ItemRepository(tx).lock(spaceId, req.id);
      item.assertVersion(req.version);
      const file = await new DesignFileRepository(tx).ofItem(item.id);
      if (!file) throw new RuleViolation('적용할 AI 제안이 없어요').because('no_ai_copy');
      return { mainId: item.penpotFileId, copyId: file.aiFileId };
    });
    if (start === null) return this.items.detail(actor, req.id);
    const { token, projectId } = await this.access.access(actor, seat.room);
    await this.browser.exclusive(async () => {
      const files = await this.penpot.files(token, projectId);
      const main = files.find((f) => f.id === start.mainId);
      const copy = files.find((f) => f.id === start.copyId);
      if (!copy) throw new RuleViolation('Penpot에 AI 제안 파일이 없어요').because('no_ai_copy');
      if (!main) throw new NotFound('Penpot에 본 파일이 없어요');
      const known = (await this.penpotItems.of(actor, seat.room.id)).get(main.id);
      if (known?.lastRevn !== main.revn) {
        const kept = await this.take(token, main);
        await this.keep(
          seat,
          main,
          kept,
          [req.requestId, PenpotImportService.APPLY_BASE],
          '',
          await this.blobs.freeBytes(),
        );
      }
      const now = new Date();
      const names: [PenpotFile, string][] = [];
      try {
        await this.penpot.rename(token, main.id, DesignFile.formerName(main.name, now));
        names.push([main, main.name]);
        await this.penpot.rename(token, copy.id, main.name);
        names.push([copy, copy.name]);
      } catch {
        await this.unname(token, names);
        throw new ExternalFailure('Penpot 파일 이름을 바꾸지 못했어요').because('penpot_apply');
      }
      try {
        const kept = await this.take(token, copy);
        const free = await this.blobs.freeBytes();
        await this.adopt(seat, req, { ...copy, name: main.name }, main.id, kept, free, now);
      } catch (error) {
        await this.unname(token, names);
        throw error;
      }
    });
    return this.items.detail(actor, req.id);
  }

  /** .penpot 묶음과 썸네일 받기 (트랜잭션 밖) */
  private async take(
    token: string,
    file: PenpotFile,
  ): Promise<{ source: Kept; preview: Kept | null }> {
    const source = await this.blobs.saveStream(
      await this.penpot.exportFile(token, file.id),
      ItemFiles.PENPOT_MAX,
      () => 'application/octet-stream',
    );
    if (source.size === 0) throw new ExternalFailure('Penpot이 빈 파일을 줬어요');
    return { source, preview: await this.preview(token, file) };
  }

  /** 바꾼 이름 되돌리기 (뒤에서부터, 실패는 넘긴다: 처음 오류를 알린다) */
  private async unname(token: string, names: readonly [PenpotFile, string][]): Promise<void> {
    for (const [file, name] of [...names].reverse())
      await this.penpot.rename(token, file.id, name).catch(() => undefined);
  }

  /** 결과물이 사본을 가리키고 사본의 판을 쌓는다. 그 사이 다른 적용 · 가져오기가 있었으면 409 */
  private adopt(
    seat: RoomSeat,
    req: PenpotApplyInput,
    copy: PenpotFile,
    replaced: string,
    kept: { source: Kept; preview: Kept | null },
    free: number,
    now: Date,
  ): Promise<void> {
    const spaceId = seat.room.space_id;
    const by: ['owner' | 'member', string | null] = [
      seat.by[0] === 'owner' ? 'owner' : 'member',
      seat.by[1],
    ];
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, PenpotImportService.APPLY);
      if (await once.previous()) return;
      const repo = new ItemRepository(tx);
      await repo.lockFiles(seat.room.id, seat.member);
      const member = seat.member === null ? null : await repo.memberBytes(seat.member);
      const size = kept.source.size + (kept.preview?.size ?? 0);
      ItemFiles.assertRoom(await repo.roomBytes(seat.room.id), member, size, free);
      const item = await repo.lock(spaceId, req.id);
      const designs = new DesignFileRepository(tx);
      const file = await designs.ofItem(item.id, true);
      if (item.penpotFileId !== replaced || file?.aiFileId !== copy.id)
        throw new Conflict('그 사이 다른 적용이 있었어요').because('penpot_moved');
      if (await repo.lockPenpot(seat.room.id, copy.id))
        throw new Conflict('AI 제안 파일을 이미 다른 결과물로 가져왔어요').because('penpot_taken');
      item.adopt(copy.id);
      item.snapshot(
        await repo.nextN(item.id),
        copy,
        kept.source,
        kept.preview,
        seat.by,
        'AI 제안 적용',
        now,
      );
      file.apply(by, replaced, now);
      await repo.save(item);
      await designs.save(file);
      await once.remember({ itemId: item.id });
    });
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

  /** 파일 하나의 판 (없으면 새 결과물). once는 [requestId, 열쇠] */
  private keep(
    seat: RoomSeat,
    file: PenpotFile,
    { source, preview }: { source: Kept; preview: Kept | null },
    onceKey: [string, string],
    note: string,
    free: number,
  ): Promise<string> {
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, onceKey[0], onceKey[1]);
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
      item.snapshot(n, file, source, preview, seat.by, note, now);
      await repo.save(item);
      await once.remember({ itemId: item.id });
      return item.id;
    });
  }

  private static same(): never {
    throw new Conflict('이미 가져온 버전이에요').because('penpot_same');
  }
}
