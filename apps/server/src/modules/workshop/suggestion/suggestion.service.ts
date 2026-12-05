import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, NotFound } from '../../platform';
import { ItemQuery } from '../item/item.query';
import type { SuggestionView } from '../item/item.view';
import { RoomQuery } from '../room/room.query';
import type { CloseSuggestionInput } from './suggestion.input';
import { SuggestionRepository } from './suggestion.repository';

// 제안 닫기 (docs/작업장.md 14.5, W3e-1): 편집 권한 이상인 사람(관리자 · 회원)이 받기 · 버리기를 마치면.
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
}
