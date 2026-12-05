import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound } from '../../platform';
import { RoomQuery } from '../room/room.query';
import { RoomSeat } from '../room/room-seat.policy';
import { itemDrafts, items } from '../workshop.schema';

// 같이 쓰기의 읽기 (docs/작업장.md 13.1 · 13.4): 블로그 작업의 글만, 그 작업의 자리(RoomSeat)로.
// 참여하지 않았거나 글이 아니면 있는지도 알리지 않는다 (404)
@Injectable()
export class ItemDraftQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /** 글이 있는 작업의 자리. open이면 보관한 작업은 422 */
  async seat(actor: Actor, itemId: string, open: boolean): Promise<RoomSeat> {
    const item = await this.row(items, { id: itemId, space_id: RoomSeat.spaceOf(actor) });
    if (!item || item.kind !== 'post') throw new NotFound('없는 글이에요');
    return this.rooms.seat(actor, item.room_id, open);
  }

  /** 붙을 때: 읽기 전용인가 (보관한 작업 · 고칠 권한(edit) 미만) */
  async readOnly(actor: Actor, itemId: string): Promise<boolean> {
    const seat = await this.seat(actor, itemId, false);
    seat.assertMay('view');
    return seat.room.state === 'archived' || !seat.may('edit');
  }

  /** 저장해 둔 쓰는 중 상태. 없으면 null */
  async state(actor: Actor, itemId: string): Promise<Uint8Array | null> {
    const seat = await this.seat(actor, itemId, false);
    const row = await this.row(itemDrafts, { item_id: itemId, space_id: seat.room.space_id });
    return row ? new Uint8Array(row.state) : null;
  }
}
