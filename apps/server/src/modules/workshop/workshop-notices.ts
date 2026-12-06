import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { Grant } from './grant/grant';
import { Publish } from './publish/publish';
import { RoomRequest } from './request/room-request';
import { Handoff } from './room/handoff';
import { Room } from './room/room';

// workshop이 알리는 것 (docs/작업장.md 12.7). 어디로 · 언제 보낼지는 platform이 정한다.
//   참여 청함(즉시): 회원이 참여 링크로 작업 · 프로젝트에 참여를 청했다. 주인이 승인 · 거절할 때까지 한 줄
//   작업장 요청(즉시, W3b): 회원이 작업에 요청을 남겼다. 관리자가 정하거나 회원이 거둘 때까지 한 줄
//   발행 계획(즉시, W4c): 결과물 버전을 구독 메일로 보낼 계획이 올라왔다. 관리자가 정하거나 거둘 때까지 한 줄
//   Moda가 연 작업(묶음, C2): Moda 에이전트가 room_open으로 프로젝트에 작업을 열었다 (승인 없이 열어 알리기만 한다)
@Injectable()
export class WorkshopNotices implements OnModuleInit {
  static readonly JOIN_REQUESTED = 'workshop.join.requested';
  static readonly ROOM_REQUESTED = 'workshop.request.pending';
  static readonly PUBLISH_PENDING = 'workshop.publish.pending';
  static readonly ROOM_OPENED = 'workshop.room.agent_opened';
  static readonly ROOM_HANDED = 'workshop.room.handed_in';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(WorkshopNotices.JOIN_REQUESTED, '작업 참여 청함', NoticeKind.IMMEDIATE)
        .from([Grant.CHANGED], (e) =>
          e.data.state === 'requested'
            ? {
                title: '작업에 참여를 청했어요',
                body: '승인하면 함께 작업할 수 있어요',
                link: e.data.roomId
                  ? `/admin/rooms/${String(e.data.roomId)}?tab=people`
                  : '/admin/rooms',
                group_key: `workshop-grant:${String(e.data.grantId)}`,
                data: { grantId: e.data.grantId },
              }
            : null,
        )
        .settledOn([Grant.CHANGED], (e) =>
          e.data.state === 'requested' ? null : `workshop-grant:${String(e.data.grantId)}`,
        ),
    );
    this.catalog.define(
      new NoticeKind(WorkshopNotices.ROOM_REQUESTED, '작업장 요청', NoticeKind.IMMEDIATE)
        .from([RoomRequest.CHANGED], (e) =>
          e.data.state === 'pending'
            ? {
                title: '작업에 요청이 왔어요',
                body: '승인하면 Moda 에이전트 대화가 열려요',
                link: `/admin/rooms/${String(e.data.roomId)}?tab=requests`,
                group_key: `workshop-request:${String(e.data.requestId)}`,
                data: { requestId: e.data.requestId },
              }
            : null,
        )
        .settledOn([RoomRequest.CHANGED], (e) =>
          e.data.state === 'pending' ? null : `workshop-request:${String(e.data.requestId)}`,
        ),
    );
    this.catalog.define(
      new NoticeKind(WorkshopNotices.PUBLISH_PENDING, '발행 계획', NoticeKind.IMMEDIATE)
        .from([Publish.CHANGED], (e) =>
          e.data.state === 'pending'
            ? {
                title: '구독 메일로 보낼 계획이 올라왔어요',
                body: '보낼 흐름을 고르고 승인하면 한 번 보내요',
                link: `/admin/rooms/${String(e.data.roomId)}?tab=publish`,
                group_key: `workshop-publish:${String(e.data.publishId)}`,
                data: { publishId: e.data.publishId },
              }
            : null,
        )
        .settledOn([Publish.CHANGED], (e) =>
          e.data.state === 'pending' ? null : `workshop-publish:${String(e.data.publishId)}`,
        ),
    );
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
