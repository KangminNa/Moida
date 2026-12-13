import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  FileSniff,
  Idempotency,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import { OutputQuery, ProjectQuery, TaskRoomQuery } from '../../task';
import { ReviewQuery } from '../review/review.query';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import type { ItemRow } from '../workshop.tables';
import { Item } from './item';
import type {
  FromOutputInput,
  LinkInput,
  PostInput,
  PutInput,
  UploadInput,
  WriteInput,
} from './item.input';
import { ItemQuery } from './item.query';
import { ItemRepository } from './item.repository';
import type { ItemPutView, ItemView } from './item.view';
import { ItemFiles } from './item-files.policy';
import { ItemLink } from './item-link.policy';

// 결과물 쓰기 (docs/작업장.md 12.2 · 12.4 · 12.5): 주인과 고칠 권한(edit) 이상의 회원이 쓴다 (RoomSeat).
// 판은 추가만, 결과물의 version으로 같은 판 위의 두 쓰기 중 하나만 통과한다 (409).
// 파일은 결과물 올리기와 같이 트랜잭션 밖에서 흘려 저장하고, 짧은 트랜잭션에서 작업 · 회원 한도를 다시 센다.
// 한도를 넘어 줄을 만들지 못한 파일은 아무도 쓰지 않는 파일로 남아 platform BlobSweepJob이 지운다
@Injectable()
export class ItemService extends BaseService {
  private static readonly POST = 'room_post';
  private static readonly OUTPUT = 'room_output';
  private static readonly PUT = 'room_put';
  private static readonly LINK = 'room_link';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
    private readonly outputs: OutputQuery,
    private readonly items: ItemQuery,
    private readonly work: TaskRoomQuery,
    private readonly reviews: ReviewQuery,
    private readonly projects: ProjectQuery,
  ) {
    super(db);
  }

  /**
   * 프로젝트 파일로 알리기 (workshop.item.versioned, 서버 자신, F2 2026-12-12). 프로젝트 없는 작업 · 링크는 그대로.
   * 보관하지 않은 프로젝트의 이름을 함께 싣는다: drive가 프로젝트 폴더를 먼저 갖춘다 (이벤트 순서가 바뀔 수 있다, 2026-12-13)
   */
  async announceFiled(actor: Actor, spaceId: string, itemId: string, n: number): Promise<void> {
    actor.assertOwnerOrSystem();
    const projectId = await this.items.projectOf(actor, spaceId, itemId);
    if (projectId === null) return;
    const projectName = await this.projects.liveName(actor, spaceId, projectId);
    await this.transaction((tx) =>
      new ItemRepository(tx).announceFiled(spaceId, itemId, n, projectName),
    );
  }

  /** 새 글 (블로그 작업) */
  async post(actor: Actor, roomId: string, req: PostInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    seat.assertPosts();
    const spaceId = seat.room.space_id;
    const id = await this.transaction(async (tx) => {
      const once = new Idempotency(tx, spaceId, req.requestId, ItemService.POST);
      const before = await once.previous();
      if (before) return String(before.itemId);
      const now = new Date();
      const item = Item.open({ spaceId, roomId, kind: 'post' }, req.title, seat.by, now);
      item.write(1, req.body, null, seat.by, '', now);
      await new ItemRepository(tx).save(item);
      await once.remember({ itemId: item.id });
      return item.id;
    });
    return this.items.detail(actor, id);
  }

  /** 글의 새 판 */
  async write(actor: Actor, req: WriteInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, await this.items.roomOf(actor, req.id), true);
    await this.transaction(async (tx) => {
      const repo = new ItemRepository(tx);
      const item = await this.lockIn(repo, seat, req.id);
      item.assertVersion(req.version);
      item.write(await repo.nextN(item.id), req.body, req.title, seat.by, req.note, new Date());
      await repo.save(item);
    });
    return this.items.detail(actor, req.id);
  }

  /** 파일 하나 올리기: 새 결과물, itemId가 있으면 그 결과물의 새 판 */
  async upload(
    actor: Actor,
    roomId: string,
    req: UploadInput,
    body: AsyncIterable<Uint8Array>,
    length: number | null,
  ): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    ItemFiles.assertName(req.name);
    ItemFiles.assertLength(length, seat.room.kind);
    let kind: ItemRow['kind'] = 'file';
    const max = ItemFiles.fileMax(seat.room.kind);
    const blob = await this.blobs.saveStream(body, max, (head) => {
      const [k, mime] = ItemFiles.kindOf(req.name, FileSniff.mimeOf(head), seat.room.kind);
      kind = k;
      return mime;
    });
    if (blob.size === 0) throw new RuleViolation('빈 파일이에요');
    const free = await this.blobs.freeBytes();
    const id = await this.keep(seat, kind, req.name, req.itemId, blob, null, req.note, free);
    return this.items.detail(actor, id);
  }

  /** 주인: 내 결과물(task)을 작업의 판으로. 파일은 같은 해시를 가리킨다 */
  async fromOutput(actor: Actor, roomId: string, req: FromOutputInput): Promise<ItemView> {
    actor.assertOwner();
    const seat = await this.rooms.seat(actor, roomId, true);
    const output = (await this.outputs.blobOf(actor, req.outputId)).toJSON();
    const free = await this.blobs.freeBytes();
    const spaceId = seat.room.space_id;
    const kind = ItemFiles.outputKind(output.name, output.mime, seat.room.kind);
    const title = output.name.slice(0, ItemFiles.NAME_MAX);
    const once = (tx: Sql) => new Idempotency(tx, spaceId, req.requestId, ItemService.OUTPUT);
    const id = await this.keep(seat, kind, title, req.itemId, output, output.id, '', free, once);
    return this.items.detail(actor, id);
  }

  /** 링크 결과물 (C, 코드 작업): 새 링크나 itemId 링크의 새 판 (상태가 바뀌면) */
  async link(actor: Actor, roomId: string, req: LinkInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    const spaceId = seat.room.space_id;
    const once = (tx: Sql) => new Idempotency(tx, spaceId, req.requestId, ItemService.LINK);
    const id = await this.keepLink(seat, req.title, req.itemId, req.link, req.note, once);
    return this.items.detail(actor, id);
  }

  /**
   * 에이전트 · 회원의 AI (MCP room_put, W1b-3 · W3d): 그 일의 작업에 새 글이나 이 일이 낸 결과물을 새 결과물 · 새 판으로,
   * 이미 있는 글에는 제안으로 (W3e-1).
   * 판은 추가만이라 본 판(version)을 묻지 않는다. request_id가 있으면 같은 값은 처음 결과물
   */
  async put(actor: Actor, req: PutInput): Promise<ItemPutView> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    const spaceId = seat.room.space_id;
    const once = (tx: Sql) =>
      req.requestId === null ? null : new Idempotency(tx, spaceId, req.requestId, ItemService.PUT);
    if (req.outputId !== null) {
      // 결과물은 에이전트의 일이 낸 것만 (회원의 AI(W3d)는 글만 올린다)
      if (actor.kind !== 'agent')
        throw new RuleViolation('결과물은 에이전트의 일에서만 올려요').because('room_output');
      const output = (await this.work.outputOf(actor, req.outputId)).toJSON();
      const free = await this.blobs.freeBytes();
      const kind = ItemFiles.outputKind(output.name, output.mime, seat.room.kind);
      const title = (req.title ?? output.name).slice(0, ItemFiles.NAME_MAX);
      const id = await this.keep(
        seat,
        kind,
        title,
        req.itemId,
        output,
        output.id,
        req.note,
        free,
        once,
      );
      return this.items.putResult(actor, id, null);
    }
    if (req.link !== null) {
      const id = await this.keepLink(seat, req.title, req.itemId, req.link, req.note, once);
      return this.items.putResult(actor, id, null);
    }
    const body = req.body ?? '';
    // 검토 에이전트의 교정 (W3e-2): 그 일의 열린 검토여야 (아니면 404 · 409)
    const review =
      req.reviewId === null ? null : await this.reviews.openFor(actor, req.reviewId, seat.room.id);
    const ids = await this.transaction(async (tx) => {
      const idem = once(tx);
      const before = await idem?.previous();
      if (before)
        return [
          String(before.itemId),
          before.suggestionId ? String(before.suggestionId) : null,
        ] as const;
      const repo = new ItemRepository(tx);
      const now = new Date();
      let item: Item;
      if (req.itemId === null) {
        seat.assertPosts();
        item = Item.open(
          { spaceId, roomId: seat.room.id, kind: 'post' },
          req.title ?? '',
          seat.by,
          now,
        );
        item.write(1, body, null, seat.by, req.note, now);
      } else {
        // 이미 있는 글이면 판이 아니라 제안 (W3e-1): 사람이 문단마다 골라 받는다. 제목은 바꾸지 않는다
        item = await this.lockIn(repo, seat, req.itemId);
        if (req.reviewId !== null && review?.item_id !== item.id)
          throw new RuleViolation('검토하는 결과물에만 교정을 남겨요').because('review_item');
        const open = await repo.openSuggestions(item.id);
        const baseN = (await repo.nextN(item.id)) - 1;
        item.suggest(baseN, body, seat.by, null, req.note, open, now, req.reviewId);
      }
      await repo.save(item);
      const suggestionId = item.addedSuggestion?.id ?? null;
      await idem?.remember({ itemId: item.id, suggestionId });
      return [item.id, suggestionId] as const;
    });
    return this.items.putResult(actor, ...ids);
  }

  /** 받은 파일을 판으로 (잠금 안에서 한도를 다시 센다) */
  private keep(
    seat: RoomSeat,
    kind: ItemRow['kind'],
    title: string,
    itemId: string | null,
    blob: { hash: string; mime: string; size: number },
    outputId: string | null,
    note: string,
    free: number,
    idempotency: ((tx: Sql) => Idempotency | null) | null = null,
  ): Promise<string> {
    const spaceId = seat.room.space_id;
    return this.transaction(async (tx) => {
      const repo = new ItemRepository(tx);
      const once = idempotency?.(tx) ?? null;
      const before = await once?.previous();
      if (before) return String(before.itemId);
      await repo.lockFiles(seat.room.id);
      ItemFiles.assertRoom(await repo.roomBytes(seat.room.id), blob.size, free);
      const now = new Date();
      const item =
        itemId === null
          ? Item.open({ spaceId, roomId: seat.room.id, kind }, title, seat.by, now)
          : await this.lockIn(repo, seat, itemId);
      item.assertKind(kind);
      const n = item.isNew ? 1 : await repo.nextN(item.id);
      item.attach(n, blob, outputId, seat.by, note, now);
      await repo.save(item);
      await once?.remember({ itemId: item.id });
      return item.id;
    });
  }

  /** 링크를 판으로 (코드 작업만, https만). 같은 requestId는 처음 결과물 */
  private keepLink(
    seat: RoomSeat,
    title: string | null,
    itemId: string | null,
    link: { kind: string; url: string; state: string | null },
    note: string,
    idempotency: (tx: Sql) => Idempotency | null,
  ): Promise<string> {
    seat.assertLinks();
    const value = ItemLink.check(link.kind, link.url, link.state);
    return this.transaction(async (tx) => {
      const once = idempotency(tx);
      const before = await once?.previous();
      if (before) return String(before.itemId);
      const repo = new ItemRepository(tx);
      const now = new Date();
      const item =
        itemId === null
          ? Item.open(
              { spaceId: seat.room.space_id, roomId: seat.room.id, kind: 'link' },
              title ?? '',
              seat.by,
              now,
            )
          : await this.lockIn(repo, seat, itemId);
      item.link(item.isNew ? 1 : await repo.nextN(item.id), value, seat.by, note, now);
      await repo.save(item);
      await once?.remember({ itemId: item.id });
      return item.id;
    });
  }

  /** 이 작업의 결과물을 잠근다 (다른 작업의 것이면 404) */
  private async lockIn(repo: ItemRepository, seat: RoomSeat, itemId: string): Promise<Item> {
    const item = await repo.lock(seat.room.space_id, itemId);
    if (item.roomId !== seat.room.id) throw new NotFound('없는 결과물이에요');
    return item;
  }
}
