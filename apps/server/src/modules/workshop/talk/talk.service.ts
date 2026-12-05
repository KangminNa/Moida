import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, RoomTalks } from '../../platform';
import { RoomQuery } from '../room/room.query';
import type { TalkInput } from './talk.input';
import { TalkQuery } from './talk.query';

// 회원의 대화 보내기 (작업장 W3c, docs/작업장.md 14.3): 대화 권한의 회원이 Moda 에이전트에게 직접 말한다.
// 문(예산 · API 키 엔진)을 본 그 트랜잭션에서 task가 등록한 길(platform RoomTalks)로 대화에 넣는다.
// 그 대화는 작업장 범위(room_only)라 일은 작업장 · 맡기기 도구만 쓰고, 빌려 줄 때 API 키 엔진으로만 돈다 (task)
@Injectable()
export class TalkService extends BaseService {
  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly talks: RoomTalks,
  ) {
    super(db);
  }

  /** 말 하나 (같은 requestId는 한 번만). 닫혔으면 422 talk_closed · talk_no_engine · talk_budget */
  async send(actor: Actor, roomId: string, req: TalkInput): Promise<void> {
    const [seat, memberId] = await this.rooms.talkSeat(actor, roomId);
    const { space_id: spaceId, id } = seat.room;
    await this.transaction(async (tx) => {
      const now = new Date();
      (await TalkQuery.gate(tx, this.talks, seat.room, now)).assertOpen();
      await this.talks.send(tx, spaceId, id, memberId, req.requestId, req.text, now);
    });
  }
}
