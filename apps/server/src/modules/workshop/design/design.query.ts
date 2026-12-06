import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, NotFound, RuleViolation } from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { RoomSeat } from '../room/room-seat.policy';
import { designFiles, items } from '../workshop.schema';
import type { ItemRow } from '../workshop.tables';

/** 디자인 도구가 다룰 결과물: 자리 · 결과물 · 사본 (없으면 null) */
export interface DesignTarget {
  readonly seat: RoomSeat;
  readonly item: Readonly<ItemRow>;
  readonly aiFileId: string | null;
}

// AI 디자인 읽기 (docs/작업장.md 14.7, W3f-1): 그 일 · 토큰의 작업에 있는 Penpot 결과물과 사본
@Injectable()
export class DesignQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
  ) {
    super(db);
  }

  /**
   * 에이전트 · 회원의 AI가 그릴 결과물: 그 일의 작업, 고칠 권한(edit) 이상, Penpot 결과물만.
   * 다른 작업 · 없는 결과물은 404, Penpot 결과물이 아니면 422 not_design, 보관한 작업은 422
   */
  async target(actor: Actor, itemId: string): Promise<DesignTarget> {
    const roomId = await this.rooms.workRoom(actor);
    const seat = await this.rooms.seat(actor, roomId, true);
    seat.assertMay('edit');
    const item = await this.row(items, { id: itemId, room_id: roomId });
    if (!item) throw new NotFound('없는 결과물이에요');
    if (item.kind !== 'penpot' || !item.penpot_file_id)
      throw new RuleViolation('Penpot에서 가져온 결과물에서만 그려요').because('not_design');
    const file = await this.row(designFiles, { item_id: item.id, applied_at: null });
    return { seat, item, aiFileId: file?.ai_file_id ?? null };
  }

  /** 그 일 · 토큰의 작업이 있는 공간 (room_design_api) */
  async workSpace(actor: Actor): Promise<string> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), false);
    return seat.room.space_id;
  }
}
