import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, NotFound } from '../../platform';
import { ItemQuery } from '../item/item.query';
import { ItemRepository } from '../item/item.repository';
import type { ItemView, SuggestionView } from '../item/item.view';
import { RoomQuery } from '../room/room.query';
import type { AcceptSuggestionInput, CloseSuggestionInput } from './suggestion.input';
import { SuggestionRepository } from './suggestion.repository';

// 제안 닫기 (docs/작업장.md 14.5, W3e-1): 편집 권한 이상인 사람(관리자 · 회원)이 받기 · 버리기를 마치면.
// 모두 받기 (K2b, 19.4): 제안은 결과물의 것이라 결과물을 잠가 새 판과 닫기를 한 트랜잭션에 쓴다.
// 보관한 작업에서는 닫지 않는다 (편집기도 읽기 전용이다)
@Injectable()
export class SuggestionService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly items: ItemQuery,
  ) {
    super(db);
  }

  async close(actor: Actor, req: CloseSuggestionInput): Promise<SuggestionView> {
    const seat = await this.rooms.seat(actor, await this.items.suggestionRoom(actor, req.id), true);
    seat.assertMay('edit');
    return this.transaction(async (tx) => {
      const repo = new SuggestionRepository(tx);
      const suggestion = await repo.lock(seat.room.space_id, req.id);
      if (suggestion.roomId !== seat.room.id) throw new NotFound('없는 제안이에요');
      suggestion.assertVersion(req.version);
      suggestion.close(seat.by, req.accepted, req.dropped, new Date());
      await repo.save(suggestion);
      return suggestion.view();
    });
  }

  /** 모두 받기: 제안 글 전체가 결과물의 새 판 (받은 사람이 쓴 판), 제안은 닫힌다 */
  async acceptAll(actor: Actor, req: AcceptSuggestionInput): Promise<ItemView> {
    const seat = await this.rooms.seat(actor, await this.items.suggestionRoom(actor, req.id), true);
    seat.assertMay('edit');
    const itemId = await this.transaction(async (tx) => {
      const repo = new SuggestionRepository(tx);
      const items = new ItemRepository(tx);
      const suggestion = await repo.lock(seat.room.space_id, req.id);
      if (suggestion.roomId !== seat.room.id) throw new NotFound('없는 제안이에요');
      suggestion.assertVersion(req.version);
      const item = await items.lock(seat.room.space_id, suggestion.itemId);
      suggestion.acceptInto(item, await items.lastPost(item.id), seat.by, new Date());
      await items.save(item);
      await repo.save(suggestion);
      return item.id;
    });
    return this.items.detail(actor, itemId);
  }
}
