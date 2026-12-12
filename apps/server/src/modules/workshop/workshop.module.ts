import { Module, type OnModuleInit } from '@nestjs/common';
import {
  BlobStore,
  CoreWorkers,
  EventCatalog,
  FindQuery,
  JobRooms,
  RoomImages,
  SecretRotation,
} from '../platform';
import { TaskModule } from '../task';
import { WorkshopArchiveQuery } from './archive/workshop-archive.query';
import { BriefController } from './brief/brief.api';
import { BriefQuery } from './brief/brief.query';
import { BriefService } from './brief/brief.service';
import { CommentController } from './comment/comment.api';
import { CommentService } from './comment/comment.service';
import { DesignQuery } from './design/design.query';
import { DesignService } from './design/design.service';
import { DesignTabGateway } from './design/design-tab.gateway';
import { ItemDraftQuery } from './draft/item-draft.query';
import { ItemDraftService } from './draft/item-draft.service';
import { CardController } from './item/card.api';
import { CardQuery } from './item/card.query';
import { CardService } from './item/card.service';
import { CardRenderGateway } from './item/card-render.gateway';
import { DesignKeepService } from './item/design-keep.service';
import { DesignNewService } from './item/design-new.service';
import { ExportController } from './item/export.api';
import { ItemController } from './item/item.api';
import { ItemQuery } from './item/item.query';
import { ItemService } from './item/item.service';
import { ItemExportQuery } from './item/item-export.query';
import { ItemFileHandler } from './item/item-file.handler';
import { ItemFindQuery } from './item/item-find.query';
import { PageKeepService } from './item/page-keep.service';
import { PenpotImportService } from './item/penpot-import.service';
import { PenpotItemQuery } from './item/penpot-item.query';
import { ModaBrowserGateway } from './penpot/moda-browser.gateway';
import {
  PenpotFileController,
  PenpotSettingsController,
  RoomPenpotController,
} from './penpot/penpot.api';
import { PenpotGateway } from './penpot/penpot.gateway';
import { PenpotQuery } from './penpot/penpot.query';
import { PenpotFileQuery } from './penpot/penpot-file.query';
import { PenpotMcpGateway } from './penpot/penpot-mcp.gateway';
import { PenpotPeopleService } from './penpot/penpot-people.service';
import { PenpotSettingService } from './penpot/penpot-setting.service';
import { PenpotSyncHandler } from './penpot/penpot-sync.handler';
import { PenpotSyncService } from './penpot/penpot-sync.service';
import { ReviewQueueHandler } from './review/review.handler';
import { ReviewJob } from './review/review.job';
import { ReviewQuery } from './review/review.query';
import { ReviewService } from './review/review.service';
import { HandoffController } from './room/handoff.api';
import { HandoffQuery } from './room/handoff.query';
import { HandoffFileController } from './room/handoff-file.api';
import { HandoffFileQuery } from './room/handoff-file.query';
import { RoomController } from './room/room.api';
import { RoomQuery } from './room/room.query';
import { RoomService } from './room/room.service';
import { RoomBoardQuery } from './room/room-board.query';
import { SuggestionController } from './suggestion/suggestion.api';
import { SuggestionService } from './suggestion/suggestion.service';
import { TemplateController } from './template/template.api';
import { TemplateCheckHandler } from './template/template.handler';
import { TemplateQuery } from './template/template.query';
import { TemplateService } from './template/template.service';
import events from './workshop.events.json';
import { WorkshopCollab } from './workshop-collab';
import { WorkshopNotices } from './workshop-notices';
import { WorkshopTools } from './workshop-tools';

// 작업장 (Moida 4, docs/작업장.md): 작업(room)마다 관리자와 에이전트가 결과를 판으로 쌓는다.
// 결과물 · 판 · 댓글 · 파일, 에이전트의 작업 도구, 글 같이 쓰기(platform CollabHub), Penpot(팀 · Moda 자리 · 사람 칸).
// 작업장 회원은 없앴다 (2026-12-09, 작업장.md 20장): 함께 일하는 사람은 Penpot 자체 계정으로 디자인 팀에만 들어온다
@Module({
  imports: [TaskModule],
  providers: [
    RoomQuery,
    RoomBoardQuery,
    RoomService,
    HandoffQuery,
    HandoffFileQuery,
    ItemQuery,
    ItemFindQuery,
    ItemExportQuery,
    WorkshopArchiveQuery,
    ItemService,
    PenpotImportService,
    PenpotItemQuery,
    CommentService,
    SuggestionService,
    ReviewQuery,
    ReviewService,
    ReviewQueueHandler,
    ItemFileHandler,
    ReviewJob,
    TemplateQuery,
    TemplateService,
    TemplateCheckHandler,
    BriefQuery,
    BriefService,
    ItemDraftQuery,
    ItemDraftService,
    {
      // Penpot (W2c): 주소는 MOIDA_PENPOT_URL (account의 OIDC와 같은 값). 없으면 Penpot 연결이 꺼져 있다
      provide: PenpotGateway,
      useFactory: () => PenpotGateway.fromEnv(process.env),
    },
    {
      // Moda의 Penpot 로그인 (W3f-0): 서버 브라우저의 조종 중계 (docker-compose.browser.yml)
      provide: ModaBrowserGateway,
      useFactory: () => new ModaBrowserGateway(),
    },
    {
      // 카드뉴스 찍기 (W4b): 같은 서버 브라우저, 찍을 때마다 새 컨텍스트 · 네트워크 끊음
      provide: CardRenderGateway,
      useFactory: () => new CardRenderGateway(),
    },
    CardQuery,
    CardService,
    {
      // Penpot MCP (W3f-1): penpot-mcp 칸, 프런트의 /mcp/stream 길 (MOIDA_PENPOT_URL)
      provide: PenpotMcpGateway,
      useFactory: () => PenpotMcpGateway.fromEnv(process.env),
    },
    PenpotQuery,
    PenpotFileQuery,
    DesignQuery,
    DesignService,
    DesignTabGateway,
    DesignKeepService,
    DesignNewService,
    PageKeepService,
    PenpotSettingService,
    PenpotSyncService,
    PenpotPeopleService,
    PenpotSyncHandler,
    WorkshopNotices,
    WorkshopCollab,
    WorkshopTools,
    ...WorkshopTools.PROVIDERS,
  ],
  controllers: [
    RoomController,
    HandoffController,
    HandoffFileController,
    ItemController,
    ExportController,
    CardController,
    CommentController,
    SuggestionController,
    BriefController,
    PenpotSettingsController,
    RoomPenpotController,
    PenpotFileController,
    TemplateController,
  ],
  exports: [WorkshopTools],
})
export class WorkshopModule implements OnModuleInit {
  constructor(
    private readonly blobs: BlobStore,
    private readonly items: ItemQuery,
    private readonly workers: CoreWorkers,
    private readonly jobRooms: JobRooms,
    private readonly brief: BriefQuery,
    private readonly rotation: SecretRotation,
    private readonly penpotSync: PenpotSyncHandler,
    private readonly penpotSettings: PenpotSettingService,
    private readonly reviewQueue: ReviewQueueHandler,
    private readonly itemFile: ItemFileHandler,
    private readonly reviewJob: ReviewJob,
    private readonly templateCheck: TemplateCheckHandler,
    private readonly roomImages: RoomImages,
    private readonly pageKeep: PageKeepService,
    private readonly penpot: PenpotGateway,
    private readonly finder: FindQuery,
    private readonly found: ItemFindQuery,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('workshop', events);
    // 찾기 (2026-12-12): 작업 결과물의 제목 · 마지막 버전의 글
    this.finder.register([ItemFindQuery.KIND], (a, i) => this.found.found(a, i));
    // 판이 가리키는 파일: 쓰는 동안 platform이 지우지 않게
    // Penpot 판의 .penpot 묶음(source_blob_hash, W2d)도 같은 길로 묻는다
    this.blobs.registerUse(
      [
        'workshop.item_versions.blob_hash',
        'workshop.item_versions.source_blob_hash',
        'workshop.card_pages.blob_hash',
      ],
      (actor, hashes) => this.items.usedBlobs(actor, hashes),
    );
    // Penpot (W2c): 작업이 바뀌면 팀이 있는지와 Moda 에이전트의 자리를 맞춘다 (사람은 관리자가 Penpot 사람 칸에서, 2026-12-09)
    this.workers.on(PenpotSyncHandler.TOPIC, this.penpotSync);
    // 작업 기억 (W3a): 작업에 묶인 일을 빌려 줄 때 task가 작업 · 기억 · 바뀐 것을 묻는다
    this.jobRooms.register({
      forJob: (actor, spaceId, roomId) => this.brief.forJob(actor, spaceId, roomId),
      // 스케줄 · 일감이 작업을 가리킬 때 (C) task가 작업이 살아 있는지와 그 프로젝트를 묻는다
      liveRoom: (sql, spaceId, roomId) => RoomQuery.liveRoom(sql, spaceId, roomId),
      // 시안 고르기 (G3): Moda가 offer_drafts에 낸 Penpot 시안 버전을 task가 묻는다
      draftVersions: (sql, spaceId, ids) => RoomBoardQuery.draftVersions(sql, spaceId, ids),
      designItems: (sql, spaceId, ids) => RoomBoardQuery.designItems(sql, spaceId, ids),
      // 회차에 연 작업 카드 (2026-12-07): 대화 상세가 회차 아래 일들이 연 작업을 묻는다
      openedBy: (sql, spaceId, ids) =>
        RoomQuery.openedBy(sql, spaceId, ids, (team, file) => this.penpot.workspaceUrl(team, file)),
    });
    // 검토 먼저 (W3e-2): 버전이 저장되면 줄 세우고, 때가 되면 검토 에이전트의 일을 연다
    this.workers.on(ReviewQueueHandler.TOPIC, this.reviewQueue);
    // 프로젝트 파일로 알리기 (F2): drive가 workshop.item.filed를 받는다
    this.workers.on(ItemFileHandler.TOPIC, this.itemFile);
    this.workers.every(this.reviewJob, ReviewJob.EVERY_MS);
    // 템플릿 (W4a): 글의 새 판을 작업이 고른 글 템플릿의 규칙으로 검사해 남긴다
    this.workers.on(TemplateCheckHandler.TOPIC, this.templateCheck);
    // 벤치마킹 판 (G2): 기능 패키지가 에이전트의 일의 작업에 찍은 화면을 파일 결과물로 남긴다 (플러그인 API 0.32)
    this.roomImages.register((actor, image) => this.pageKeep.keep(actor, image));
    this.rotation.register('Penpot 토큰', (actor) => this.penpotSettings.resealSecrets(actor));
  }
}
