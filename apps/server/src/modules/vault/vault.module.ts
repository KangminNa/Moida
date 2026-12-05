import { Module, type OnModuleInit } from '@nestjs/common';
import {
  BlobStore,
  CoreWorkers,
  EventCatalog,
  LibraryQuery,
  LibraryTrashService,
} from '../platform';
import { BasketController } from './basket/basket.api';
import { BasketQuery } from './basket/basket.query';
import { BasketService } from './basket/basket.service';
import { BasketGetTool, KeepPageTool } from './basket/basket.tool';
import { CategoryController } from './category/category.api';
import { CategoryQuery } from './category/category.query';
import { ChangeController } from './change/change.api';
import { ChangeQuery } from './change/change.query';
import { ChangeService } from './change/change.service';
import { SubmitChangesTool } from './change/change.tool';
import { ReviewPolicy } from './change/review.policy';
import { GraphController } from './graph/graph.api';
import { GraphQuery } from './graph/graph.query';
import { NeighborsTool } from './graph/graph.tool';
import { ProjectRuleController } from './project/project-rule.api';
import { ProjectRuleQuery } from './project/project-rule.query';
import { ProjectRuleService } from './project/project-rule.service';
import { RunMemosTool, SaveRunRecordTool } from './session/run-record.tool';
import { SessionController } from './session/session.api';
import { TrashSessionsInput } from './session/session.input';
import { SessionQuery } from './session/session.query';
import { SessionService } from './session/session.service';
import {
  CheckSessionTool,
  GetSessionTool,
  SaveSessionTool,
  SearchSessionsTool,
} from './session/session.tool';
import { ReadTranscriptTool, SaveNoteTool, SaveTranscriptTool } from './session/transcript.tool';
import { WorkSessionQuery } from './session/work-session.query';
import { FlowSettledHandler } from './tidy/flow-settled.handler';
import { TidyController } from './tidy/tidy.api';
import { FlowEventInput } from './tidy/tidy.input';
import { TidyQuery } from './tidy/tidy.query';
import { TidyService } from './tidy/tidy.service';
import { TidyDailyJob } from './tidy/tidy-daily.job';
import { TidyRequestHandler } from './tidy/tidy-request.handler';
import events from './vault.events.json';
import { ArchiveController } from './vault-archive.api';
import { VaultArchiveQuery } from './vault-archive.query';
import { VaultNotices } from './vault-notices';
import { VaultSettings } from './vault-settings';
import { VaultTools } from './vault-tools';
import { WikiController } from './wiki/wiki.api';
import { TrashWikisInput } from './wiki/wiki.input';
import { WikiQuery } from './wiki/wiki.query';
import { GetWikiTool, SearchWikisTool } from './wiki/wiki.tool';
import { WikiReadService } from './wiki/wiki-read.service';
import { WikiScoreController } from './wiki-score/wiki-score.api';
import { WikiScoreQuery } from './wiki-score/wiki-score.query';
import { WikiScoreService } from './wiki-score/wiki-score.service';
import { WikiStaleJob } from './wiki-score/wiki-stale.job';

// AI 작업 세션과 그래프: 세션 저장·찾기·읽기(원문 · 프로젝트 규칙 포함), wiki · 카테고리, 변경 묶음(검토·되돌리기), 세션 정리 요청,
// 그래프 보기(wiki끼리), 보관 형식 내보내기, wiki 점수, 소재(스크랩, 2026-12-05 S9에 app 모듈에서 옮김). 검색의 카드 · 글과는 잇지 않는다 (원칙 4).
@Module({
  providers: [
    VaultNotices,
    VaultSettings,
    SessionService,
    SessionQuery,
    WorkSessionQuery,
    SaveSessionTool,
    CheckSessionTool,
    SearchSessionsTool,
    GetSessionTool,
    SaveTranscriptTool,
    ReadTranscriptTool,
    SaveNoteTool,
    RunMemosTool,
    SaveRunRecordTool,
    ProjectRuleQuery,
    ProjectRuleService,
    ReviewPolicy,
    ChangeService,
    ChangeQuery,
    SubmitChangesTool,
    WikiQuery,
    WikiReadService,
    SearchWikisTool,
    GetWikiTool,
    WikiScoreQuery,
    WikiScoreService,
    WikiStaleJob,
    CategoryQuery,
    TidyQuery,
    TidyService,
    TidyRequestHandler,
    FlowSettledHandler,
    TidyDailyJob,
    GraphQuery,
    NeighborsTool,
    VaultArchiveQuery,
    BasketService,
    BasketQuery,
    BasketGetTool,
    KeepPageTool,
    VaultTools,
  ],
  controllers: [
    SessionController,
    ProjectRuleController,
    WikiController,
    WikiScoreController,
    CategoryController,
    ChangeController,
    TidyController,
    GraphController,
    ArchiveController,
    BasketController,
  ],
  exports: [VaultTools],
})
export class VaultModule implements OnModuleInit {
  constructor(
    private readonly workers: CoreWorkers,
    private readonly tidy: TidyRequestHandler,
    private readonly flowSettled: FlowSettledHandler,
    private readonly tidyDaily: TidyDailyJob,
    private readonly stale: WikiStaleJob,
    private readonly library: LibraryQuery,
    private readonly sessions: SessionQuery,
    private readonly wikis: WikiQuery,
    private readonly libraryTrash: LibraryTrashService,
    private readonly changes: ChangeService,
    private readonly basket: BasketQuery,
    private readonly basketService: BasketService,
    private readonly blobs: BlobStore,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('vault', events);
    this.workers.on('vault.session.saved', this.tidy);
    // 끝난 요청의 작업 세션을 wiki 정리에 (S2): 맨 위 작업이 끝나거나 결과 카드를 정했을 때
    this.workers.on(FlowEventInput.TASK_CHANGED, this.flowSettled);
    for (const topic of FlowEventInput.APPROVAL_TOPICS) this.workers.on(topic, this.flowSettled);
    // 보관함 (2차 5단계): 세션 · 위키
    this.library.register([SessionQuery.LIBRARY_KIND], (a, f) => this.sessions.library(a, f));
    this.library.register([WikiQuery.LIBRARY_KIND], (a, f) => this.wikis.library(a, f));
    // 보관함의 일괄 지우기 (2026-11-23): 지금 판을 읽어 한 변경 묶음으로 휴지통에 (되살릴 수 있다)
    this.libraryTrash.register([SessionQuery.LIBRARY_KIND], async (a, ids) =>
      this.changes.trashMany(a, TrashSessionsInput.of(await this.sessions.liveVersions(a, ids))),
    );
    this.libraryTrash.register([WikiQuery.LIBRARY_KIND], async (a, ids) =>
      this.changes.trashMany(a, TrashWikisInput.of(await this.wikis.liveVersions(a, ids))),
    );
    // 소재(스크랩): 보관함의 읽은 글 · 하나씩 지울 때처럼 바로 지우는 일괄 지우기, 파일을 가리키는 칸
    this.library.register([BasketQuery.LIBRARY_KIND], (a, f) => this.basket.library(a, f));
    this.libraryTrash.register([BasketQuery.LIBRARY_KIND], (a, ids) =>
      this.basketService.removeMany(a, ids),
    );
    this.blobs.registerUse(['work.basket_items.blob_hash'], (actor, hashes) =>
      this.basket.usedBlobs(actor, hashes),
    );
    this.workers.every(this.stale, WikiStaleJob.EVERY_MS);
    // 세션 정리를 하루 한 번 몰아서 (2차 7단계)
    this.workers.due(this.tidyDaily);
  }
}
