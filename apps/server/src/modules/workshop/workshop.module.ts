import { Module, type OnModuleInit } from '@nestjs/common';
import { BlobStore, EventCatalog } from '../platform';
import { TaskModule } from '../task';
import { CommentController } from './comment/comment.api';
import { CommentService } from './comment/comment.service';
import { ItemDraftQuery } from './draft/item-draft.query';
import { ItemDraftService } from './draft/item-draft.service';
import { GrantController, JoinLinkController } from './grant/grant.api';
import { GrantService } from './grant/grant.service';
import { JoinService } from './grant/join.service';
import { ItemController } from './item/item.api';
import { ItemQuery } from './item/item.query';
import { ItemService } from './item/item.service';
import { WorkshopMemberController } from './member/workshop-member.api';
import { RoomController } from './room/room.api';
import { RoomQuery } from './room/room.query';
import { RoomService } from './room/room.service';
import events from './workshop.events.json';
import { WorkshopCollab } from './workshop-collab';
import { WorkshopNotices } from './workshop-notices';
import { WorkshopTools } from './workshop-tools';

// 작업장 (Moida 4, docs/작업장.md): 작업(room)마다 사람(주인 · 회원)과 에이전트가 결과를 판으로 쌓는다.
// W1b-1: 작업 · 참여(초대 · 참여 링크 · 승인) · 회원의 작업 보기. W1b-2: 결과물 · 판 · 댓글 · 파일 올리기. W1b-3: 에이전트의 작업 도구(room · room_put · room_comment). W2a: 글 같이 쓰기(쓰는 중 상태, platform CollabHub). 회원은 account에 있고 주소는 platform MemberDirectory로 읽는다
@Module({
  imports: [TaskModule],
  providers: [
    RoomQuery,
    RoomService,
    GrantService,
    JoinService,
    ItemQuery,
    ItemService,
    CommentService,
    ItemDraftQuery,
    ItemDraftService,
    WorkshopNotices,
    WorkshopCollab,
    WorkshopTools,
    ...WorkshopTools.PROVIDERS,
  ],
  controllers: [
    RoomController,
    GrantController,
    JoinLinkController,
    WorkshopMemberController,
    ItemController,
    CommentController,
  ],
  exports: [WorkshopTools],
})
export class WorkshopModule implements OnModuleInit {
  constructor(
    private readonly blobs: BlobStore,
    private readonly items: ItemQuery,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('workshop', events);
    // 판이 가리키는 파일: 쓰는 동안 platform이 지우지 않게
    this.blobs.registerUse(['workshop.item_versions.blob_hash'], (actor, hashes) =>
      this.items.usedBlobs(actor, hashes),
    );
  }
}
