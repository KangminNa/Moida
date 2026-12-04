import { Logger, Module, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import {
  ActionChecks,
  BlobStore,
  CapabilityRegistry,
  CoreWorkers,
  EventCatalog,
  HostGate,
  LibraryQuery,
  LibraryTrashService,
  Lookups,
  SystemActor,
} from '../platform';
import { App } from './app/app';
import { AppController, AppDomainController } from './app/app.api';
import { AppQuery } from './app/app.query';
import { AppService } from './app/app.service';
import { AppArchiveQuery } from './app/app-archive.query';
import { AppPublishCapability } from './app/app-publish.capability';
import events from './app.events.json';
import { AppCodeController, AppSiteController } from './app-code/app-code.api';
import { AppCodeQuery } from './app-code/app-code.query';
import { AppCodeService } from './app-code/app-code.service';
import { AppCodeBaseTool, AppCodeUploadTool } from './app-code/app-code.tool';
import { AppCodeBuiltHandler } from './app-code/app-code-built.handler';
import { AppCodeConvertService } from './app-code/app-code-convert.service';
import { AppCodeShowCapability } from './app-code/app-code-show.capability';
import { AppScreenQuery } from './app-code/app-screen.query';
import { AppSiteQuery } from './app-code/app-site.query';
import { AppStarterGateway } from './app-code/app-starter.gateway';
import { AppNotices } from './app-notices';
import { AppSettings } from './app-settings';
import { AppTools } from './app-tools';
import { BasketController } from './basket/basket.api';
import { BasketQuery } from './basket/basket.query';
import { BasketService } from './basket/basket.service';
import { BasketGetTool, KeepPageTool } from './basket/basket.tool';
import { PageController } from './page/page.api';
import { PageQuery } from './page/page.query';
import { PageService } from './page/page.service';
import { PageBaseTool } from './page/page.tool';
import { PageArchiveQuery } from './page/page-archive.query';
import { PageBuiltHandler } from './page/page-built.handler';

// 방문자가 읽는 스토어의 앱과 그 코드 · AI가 만든 페이지 · 소재(스크랩). 글 · 메뉴 · 호 · 사진은 2026-12-02(Moida 2 S5c)에 없앴다:
// 글은 앱 표의 줄이다 (community). vault는 소재의 세션을 확인할 때 Lookups로만 읽는다.
@Module({
  providers: [
    AppNotices,
    AppSettings,
    AppArchiveQuery,
    PageArchiveQuery,
    BasketService,
    BasketQuery,
    BasketGetTool,
    KeepPageTool,
    PageBaseTool,
    AppTools,
    PageService,
    PageQuery,
    PageBuiltHandler,
    // 스토어의 앱 (스토어 1단계)
    AppService,
    AppQuery,
    // 앱 코드 (스토어 1-6)
    AppCodeService,
    AppCodeQuery,
    AppSiteQuery,
    AppScreenQuery,
    AppCodeConvertService,
    AppCodeBaseTool,
    AppCodeUploadTool,
    AppCodeBuiltHandler,
    AppCodeShowCapability,
    AppPublishCapability,
    { provide: AppStarterGateway, useFactory: () => AppStarterGateway.fromEnv() },
  ],
  controllers: [
    BasketController,
    PageController,
    AppController,
    AppDomainController,
    AppCodeController,
    AppSiteController,
  ],
  exports: [AppTools],
})
export class AppsModule implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    private readonly workers: CoreWorkers,
    private readonly capabilities: CapabilityRegistry,
    private readonly blobs: BlobStore,
    private readonly basket: BasketQuery,
    private readonly built: PageBuiltHandler,
    private readonly pages: PageQuery,
    private readonly library: LibraryQuery,
    private readonly libraryTrash: LibraryTrashService,
    private readonly basketService: BasketService,
    private readonly checks: ActionChecks,
    private readonly apps: AppQuery,
    private readonly appCodeBuilt: AppCodeBuiltHandler,
    private readonly appCodeShow: AppCodeShowCapability,
    private readonly appPublish: AppPublishCapability,
    private readonly appCode: AppCodeQuery,
    private readonly lookups: Lookups,
    private readonly gate: HostGate,
    private readonly site: AppSiteQuery,
    private readonly convert: AppCodeConvertService,
  ) {}

  /**
   * 템플릿 앱 전환 (2026-11-28, 스토어 14 A5): 템플릿 버전이 보이는 앱을 정적 버전으로, 그 뒤 옛 커뮤니티 종류 앱의 선언서에
   * 회원 글(community)을 켠다. 전환할 앱이 없으면 아무것도 하지 않는다.
   * 기다리지 않는다: 서버는 바로 요청을 받는다 (전환이 끝나기 전 잠깐은 앞 버전이 그대로 보인다)
   */
  onApplicationBootstrap(): void {
    const system = new SystemActor();
    this.convert
      .convertAll(system)
      .then(() => this.convert.markCommunities(system))
      .catch((error: unknown) => new Logger('템플릿 앱 전환').error('전환하지 못했어요', error));
  }

  onModuleInit(): void {
    EventCatalog.define('app', events);
    // 승인을 거치는 일은 능력으로 (Moida 2 S1): 승인되면 task가 runApproved를 부른다. 앱 코드 공개 · 대화의 앱 배포는
    // 서버만 승인을 올려 도구로 열지 않는다
    this.capabilities.register(this.appCodeShow);
    this.capabilities.register(this.appPublish);
    // 만들기 작업이 끝나며 알린 페이지 (task가 보낸다)
    this.workers.on(PageBuiltHandler.TOPIC, this.built);
    // 앱 코드를 고친 만들기 작업 (스토어 1-6, task가 보낸다)
    this.workers.on(AppCodeBuiltHandler.TOPIC, this.appCodeBuilt);
    // 보관함 (2차 5단계): 페이지 · 읽은 글(소재의 링크)
    this.library.register([PageQuery.LIBRARY_KIND], (a, f) => this.pages.library(a, f));
    this.library.register([BasketQuery.LIBRARY_KIND], (a, f) => this.basket.library(a, f));
    // 보관함의 일괄 지우기 (2026-11-23): 스크랩은 하나씩 지울 때처럼 바로. 페이지는 페이지 화면에서
    this.libraryTrash.register([BasketQuery.LIBRARY_KIND], (a, ids) =>
      this.basketService.removeMany(a, ids),
    );
    // 앱 이름 (스토어 2단계): task가 대화의 앱을 확인한다 (관리자는 공간의 앱, 그 밖은 공개 앱)
    this.lookups.provide('app', (a, ids) => this.apps.names(a, ids));
    this.lookups.provide('app-url', (a, ids) => this.apps.urls(a, ids));
    this.lookups.provide('app-id', (a, slugs) => this.apps.idsBySlug(a, slugs));
    // 미리 보기 토큰의 앱 (S5 남은 일): community가 미리 보기 주소의 앱 표 줄 읽기에서 묻는다
    this.lookups.provide('app-ticket', (a, tokens) => this.site.ticketApps(a, tokens));
    // 커뮤니티 앱 (스토어 3-1): community가 공개된 커뮤니티 앱인지 묻는다 (관리자는 공간의 커뮤니티 앱)
    this.lookups.provide('community-app', (a, ids) => this.apps.names(a, ids, true));
    // 회원을 받는 앱 (스토어 12.3): 커뮤니티 앱과 선언서에 members를 적은 앱. community의 회원 API가 묻는다
    this.lookups.provide('member-app', (a, ids) => this.apps.memberApps(a, ids));
    // 앱마다 도메인 (스토어 3-0): blog가 앱 도메인에서 여는 경로는 앱 아이콘 · 연결 확인 값뿐이다
    // (화면은 웹이 그리고, 웹은 서버를 기본 이름으로 부른다)
    this.gate.registerApps((a) => this.apps.hosts(a));
    this.gate.openPaths([/^\/api\/apps\/by-slug\/[^/]+\/icon$/, /^\/\.well-known\/moida-domain$/]);
    // 결과 카드 전에 앱 공개의 빠진 점
    this.checks.register(App.PUBLISH_ACTION, (a, id) => this.apps.publishProblem(a, id));
    // 파일을 가리키는 칸: 쓰는 동안 platform이 파일을 지우지 않게
    this.blobs.registerUse(['work.basket_items.blob_hash'], (actor, hashes) =>
      this.basket.usedBlobs(actor, hashes),
    );
    this.blobs.registerUse(['app.apps.icon_blob_hash'], (actor, hashes) =>
      this.apps.usedBlobs(actor, hashes),
    );
    // 페이지 판의 파일은 files(jsonb) 안에 있다
    this.blobs.registerUse(['app.page_revisions.files'], (actor, hashes) =>
      this.pages.usedBlobs(actor, hashes),
    );
    // 앱 코드 버전의 파일도 files(jsonb) 안에 있다 (스토어 1-6)
    this.blobs.registerUse(['app.app_code_versions.files'], (actor, hashes) =>
      this.appCode.usedBlobs(actor, hashes),
    );
  }
}
