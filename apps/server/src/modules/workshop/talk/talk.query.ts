import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, RoomTalks, type Sql } from '../../platform';
import type { RoomTalkView } from '../../task';
import { RoomQuery } from '../room/room.query';
import { TalkGate } from './talk-gate.policy';

// 회원의 대화 읽기 (작업장 W3c, docs/작업장.md 14.3): 대화 권한 이상의 회원이 자기 대화만. 관리자는 콘솔의 대화에서 본다
@Injectable()
export class TalkQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly talks: RoomTalks,
  ) {
    super(db);
  }

  /** 내 대화와 지금 말할 수 있는지 (관리자 403, 대화 권한 아래 403, 참여하지 않았거나 보관한 작업 404) */
  async read(actor: Actor, roomId: string): Promise<RoomTalkView> {
    const [seat, memberId] = await this.rooms.talkSeat(actor, roomId);
    const { space_id: spaceId, id } = seat.room;
    const gate = await TalkQuery.gate(this.sql, this.talks, seat.room, new Date());
    // 모양은 task의 RoomTalkView (platform 등록부는 모양을 모른다)
    return (await this.talks.read(this.sql, spaceId, id, memberId, gate.closed)) as RoomTalkView;
  }

  /** 지금 이 작업의 회원 대화가 열렸는가 (읽기 · 보내기가 함께 쓴다) */
  static async gate(
    sql: Sql,
    talks: RoomTalks,
    room: { space_id: string; id: string; talk_budget_micros: number | null },
    now: Date,
  ): Promise<TalkGate> {
    const budget = room.talk_budget_micros;
    if (budget === null) return TalkGate.of(null, false, 0);
    const ready = await talks.keyReady(sql, room.space_id);
    return TalkGate.of(budget, ready, await talks.spent(sql, room.space_id, room.id, now));
  }

  /** 작업의 이번 달 회원 대화 예산 (USD micros). 닫혔거나 보관한 작업이면 null (task가 하위 작업을 맡길 때, platform JobRooms) */
  static async budget(sql: Sql, spaceId: string, roomId: string): Promise<number | null> {
    const [row] = await sql<{ talk_budget_micros: number | null }[]>`
      SELECT talk_budget_micros FROM workshop.rooms
      WHERE id = ${roomId} AND space_id = ${spaceId} AND state = 'active'`;
    return row?.talk_budget_micros ?? null;
  }
}
