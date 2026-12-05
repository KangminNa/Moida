import { Injectable, type OnModuleInit } from '@nestjs/common';
import { RoomTalks } from '../platform';
import { RoomTalk } from './chat/room-talk';

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): workshop이 권한 · 예산을 본 그 트랜잭션에서 말을 넣고 읽게
// platform RoomTalks에 등록한다 (task.module이 길어지지 않게 따로)
@Injectable()
export class TaskRoomTalks implements OnModuleInit {
  constructor(private readonly talks: RoomTalks) {}

  onModuleInit(): void {
    this.talks.register({
      send: (sql, spaceId, roomId, memberId, requestId, text, now) =>
        new RoomTalk(sql).send(spaceId, roomId, memberId, requestId, text, now),
      read: (sql, spaceId, roomId, memberId, closed) =>
        new RoomTalk(sql).read(spaceId, roomId, memberId, closed),
      spent: (sql, spaceId, roomId, now) => new RoomTalk(sql).spent(spaceId, roomId, now),
      keyReady: (sql, spaceId) => new RoomTalk(sql).keyReady(spaceId),
    });
  }
}
