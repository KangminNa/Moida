import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  Idempotency,
  type RoomImage,
  type RoomImageKept,
  type Sql,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import { Item } from './item';
import { ItemRepository } from './item.repository';
import { ItemFiles } from './item-files.policy';

// 일의 작업에 그림 남기기 (G2 벤치마킹 판, 2026-12-06, docs/작업장.md 19.8): 기능 패키지(browser-tabs의 browser_read_keep)가
// 쿠키 없는 새 창에서 찍은 공개 사이트의 첫 화면을 platform RoomImages로 넘기면, 그 일이 가리키는 작업의 새 파일 결과물
// "<제목>"으로 남긴다. 출처 주소는 버전 메모에. 파일 저장은 트랜잭션 밖에서, 짧은 트랜잭션에서 한도를 다시 세고 버전을 더한다
// (DesignKeepService와 같은 순서). 에이전트 · 회원의 AI만, 고칠 권한 이상 (room_put과 같은 자리)
@Injectable()
export class PageKeepService extends BaseService {
  private static readonly KEY = 'room_page_keep';
  /** 버전 메모 (Item의 메모 한도 300자 안) */
  private static readonly NOTE_MAX = 300;

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  async keep(actor: Actor, image: RoomImage): Promise<RoomImageKept> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    seat.assertMay('edit');
    const room = seat.room;
    const spaceId = room.space_id;
    const once = (tx: Sql) => new Idempotency(tx, spaceId, image.requestId, PageKeepService.KEY);
    const kept = (done: Record<string, unknown>): RoomImageKept => ({
      roomId: room.id,
      itemId: String(done.itemId),
      versionId: String(done.versionId),
    });
    const done = await this.transaction((tx) => once(tx).peek());
    if (done) return kept(done);
    const blob = await this.blobs.save(image.bytes, image.mime);
    const free = await this.blobs.freeBytes();
    return this.transaction(async (tx) => {
      const idem = once(tx);
      const before = await idem.previous();
      if (before) return kept(before);
      const repo = new ItemRepository(tx);
      await repo.lockFiles(room.id, seat.member);
      const member = seat.member === null ? null : await repo.memberBytes(seat.member);
      ItemFiles.assertRoom(await repo.roomBytes(room.id), member, blob.size, free);
      const now = new Date();
      const item = Item.open(
        { spaceId, roomId: room.id, kind: 'file' },
        image.title.slice(0, ItemFiles.NAME_MAX),
        seat.by,
        now,
      );
      const note = [image.note, image.link ? `출처: ${image.link}` : '']
        .filter((line) => line !== '')
        .join('\n');
      item.attach(1, blob, null, seat.by, note.slice(0, PageKeepService.NOTE_MAX), now);
      item.via(seat.engine);
      await repo.save(item);
      const result = { itemId: item.id, versionId: item.addedVersion?.id ?? '' };
      await idem.remember(result);
      return kept(result);
    });
  }
}
