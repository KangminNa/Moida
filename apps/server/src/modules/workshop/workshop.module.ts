import { Module, type OnModuleInit } from '@nestjs/common';
import { EventCatalog } from '../platform';
import { TaskModule } from '../task';
import { GrantController, JoinLinkController } from './grant/grant.api';
import { GrantService } from './grant/grant.service';
import { JoinService } from './grant/join.service';
import { WorkshopMemberController } from './member/workshop-member.api';
import { RoomController } from './room/room.api';
import { RoomQuery } from './room/room.query';
import { RoomService } from './room/room.service';
import events from './workshop.events.json';
import { WorkshopNotices } from './workshop-notices';

// 작업장 (Moida 4, docs/작업장.md): 작업(room)마다 사람(주인 · 회원)과 에이전트가 결과를 판으로 쌓는다.
// W1b-1: 작업 · 참여(초대 · 참여 링크 · 승인) · 회원의 작업 보기. 회원은 account에 있고 주소는 platform MemberDirectory로 읽는다
@Module({
  imports: [TaskModule],
  providers: [RoomQuery, RoomService, GrantService, JoinService, WorkshopNotices],
  controllers: [RoomController, GrantController, JoinLinkController, WorkshopMemberController],
})
export class WorkshopModule implements OnModuleInit {
  onModuleInit(): void {
    EventCatalog.define('workshop', events);
  }
}
