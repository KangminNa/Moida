import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  Idempotency,
  NotFound,
  type Sql,
} from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import { TemplateQuery } from '../template/template.query';
import type { CardInput } from './card.input';
import { CardQuery } from './card.query';
import type { CardPutView } from './card.view';
import { CardDeck } from './card-deck.policy';
import { CardRenderGateway } from './card-render.gateway';
import { Item } from './item';
import { ItemQuery } from './item.query';
import { ItemRepository } from './item.repository';
import type { ItemView } from './item.view';
import { ItemFiles } from './item-files.policy';

// 카드뉴스 쓰기 (작업장 W4b, docs/작업장.md 15.2): 카드뉴스 템플릿의 슬롯을 장마다 채워 서버 브라우저가 PNG로 찍는다 (AI 없음).
// 찍기 · 파일 저장은 트랜잭션 밖에서, 짧은 트랜잭션에서 작업 · 회원 한도를 다시 세고 버전을 더한다 (PenpotImportService와 같은 순서).
// 사람(관리자 · 편집 권한 이상의 회원)은 쓸 수 있는 카드뉴스 템플릿 모두, 에이전트 · 회원의 AI는 작업이 고른 것만
@Injectable()
export class CardService extends BaseService {
  private static readonly KEY = 'room_card';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly items: ItemQuery,
    private readonly templates: TemplateQuery,
    private readonly cards: CardQuery,
    private readonly blobs: BlobStore,
    private readonly render: CardRenderGateway,
  ) {
    super(db);
  }

  /** 새 카드뉴스 (POST api/rooms/:id/cards) */
  async create(actor: Actor, roomId: string, req: CardInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, roomId, true);
    return this.items.detail(actor, await this.make(actor, seat, req, false));
  }

  /** 카드뉴스의 새 버전 (POST api/room-items/:id/cards) */
  async revise(actor: Actor, req: CardInput): Promise<ItemView> {
    const seat = await this.rooms.seat(
      actor,
      await this.items.roomOf(actor, String(req.itemId)),
      true,
    );
    return this.items.detail(actor, await this.make(actor, seat, req, false));
  }

  /** MCP room_card (에이전트 · 회원의 AI): 그 일 · 토큰의 작업에 */
  async put(actor: Actor, req: CardInput): Promise<CardPutView> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    return this.cards.putResult(actor, await this.make(actor, seat, req, true));
  }

  private async make(actor: Actor, seat: RoomSeat, req: CardInput, ai: boolean): Promise<string> {
    seat.assertMay('edit');
    const spaceId = seat.room.space_id;
    const once = (tx: Sql) =>
      req.requestId === null ? null : new Idempotency(tx, spaceId, req.requestId, CardService.KEY);
    const done = await this.transaction((tx) => once(tx)?.peek() ?? Promise.resolve(null));
    if (done) return String(done.itemId);
    const template = await this.templates.cardFrame(
      actor,
      seat.room,
      req.templateId,
      req.itemId,
      ai,
    );
    const defs = template.slots.slots;
    const deck = CardDeck.of(defs, req.cards);
    const images = await this.cards.images(actor, seat.room.id, deck.imageIds(defs));
    const pngs = await this.render.render(template.frame, deck.filled(defs, images));
    const shots: { hash: string; size: number }[] = [];
    for (const png of pngs) shots.push(await this.blobs.save(png, 'image/png'));
    const total = shots.reduce((sum, s) => sum + s.size, 0);
    const free = await this.blobs.freeBytes();
    const size = { versionId: template.versionId, ...template.frame };
    return this.transaction(async (tx) => {
      const idem = once(tx);
      const before = await idem?.previous();
      if (before) return String(before.itemId);
      const repo = new ItemRepository(tx);
      await repo.lockFiles(seat.room.id, seat.member);
      const member = seat.member === null ? null : await repo.memberBytes(seat.member);
      ItemFiles.assertRoom(await repo.roomBytes(seat.room.id), member, total, free);
      const now = new Date();
      const item =
        req.itemId === null
          ? Item.open(
              { spaceId, roomId: seat.room.id, kind: 'card' },
              req.title ?? '',
              seat.by,
              now,
            )
          : await this.lockIn(repo, seat, req.itemId);
      const n = item.isNew ? 1 : await repo.nextN(item.id);
      item.deck(n, size, deck.toJSON(), shots, seat.by, req.note, now);
      item.via(seat.engine);
      await repo.save(item);
      await idem?.remember({ itemId: item.id });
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
