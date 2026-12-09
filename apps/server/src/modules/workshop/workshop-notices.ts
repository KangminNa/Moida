import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { Handoff } from './room/handoff';
import { Room } from './room/room';

// workshop이 알리는 것 (docs/작업장.md 12.7). 어디로 · 언제 보낼지는 platform이 정한다.
//   Moda가 연 작업(묶음, C2): Moda 에이전트가 room_open으로 프로젝트에 작업을 열었다 (승인 없이 열어 알리기만 한다)
@Injectable()
export class WorkshopNotices implements OnModuleInit {
  static readonly ROOM_OPENED = 'workshop.room.agent_opened';
  static readonly ROOM_HANDED = 'workshop.room.handed_in';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(WorkshopNotices.ROOM_OPENED, 'Moda가 연 작업', NoticeKind.DIGEST).from(
        [Room.OPENED],
        (e) =>
          e.data.by === 'agent'
            ? {
                title: 'Moda 에이전트가 작업을 열었어요',
                body: String(e.data.name),
                link: `/admin/rooms/${String(e.data.roomId)}`,
                group_key: `workshop-room-open:${String(e.data.roomId)}`,
                data: { roomId: e.data.roomId },
              }
            : null,
      ),
    );
    // 넘겨주기 (H): 받은 작업에 새로 넘어옴. Moda 에이전트가 넘긴 것만 (관리자는 스스로 넘겼다)
    this.catalog.define(
      new NoticeKind(WorkshopNotices.ROOM_HANDED, '작업에 넘어온 버전', NoticeKind.DIGEST).from(
        [Handoff.HANDED],
        (e) =>
          e.data.byKind === 'agent'
            ? {
                title: 'Moda 에이전트가 버전을 넘겼어요',
                body: '앞 작업의 결과물이 다음 작업에 넘어왔어요',
                link: `/admin/rooms/${String(e.data.roomId)}`,
                group_key: `workshop-handoff:${String(e.data.handoffId)}`,
                data: { roomId: e.data.roomId, handoffId: e.data.handoffId },
              }
            : null,
      ),
    );
  }
}
