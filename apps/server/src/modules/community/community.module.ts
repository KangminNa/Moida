import { Module, type OnModuleInit } from '@nestjs/common';
import {
  ArchiveQuery,
  BlobStore,
  CapabilityRegistry,
  CoreWorkers,
  EventCatalog,
  HostGate,
  Lookups,
  PasswordHasher,
  SecretRotation,
} from '../platform';
import { AccountAdminController, AccountController } from './account/account.api';
import { AccountQuery } from './account/account.query';
import { AccountService } from './account/account.service';
import { AccountMailService } from './account/account-mail.service';
import { NewsUnsubscribedHandler } from './account/news-unsubscribed.handler';
import { StoreAccountController } from './account/store-account.api';
import { StoreJoinController } from './account/store-join.api';
import { StoreJoinService } from './account/store-join.service';
import { StoreSessionController } from './account/store-session.api';
import { CommentController } from './comment/comment.api';
import { CommentService } from './comment/comment.service';
import events from './community.events.json';
import { CommunityNotices } from './community-notices';
import { CommunitySettings } from './community-settings';
import { CommunityTools } from './community-tools';
import {
  AppDataAdminController,
  AppDataController,
  AppFeedController,
  AppRowAdminController,
} from './data/app-data.api';
import { AppDataQuery } from './data/app-data.query';
import { AppDataService } from './data/app-data.service';
import { AppRowsTool } from './data/app-data.tool';
import { AppDataArchiveQuery } from './data/app-data-archive.query';
import { AppDataRestore } from './data/app-data-restore';
import {
  AppFileAdminController,
  AppFileController,
  AppFileMemberController,
} from './data/app-file.api';
import { AppFileQuery } from './data/app-file.query';
import { AppFileService } from './data/app-file.service';
import { AppRemovedHandler } from './data/app-removed.handler';
import { AppRowQuery } from './data/app-row.query';
import { AppRowPublishCapability } from './data/app-row-publish.capability';
import { AppRowPublishService } from './data/app-row-publish.service';
import { AppRowSaveCapability } from './data/app-row-save.capability';
import { AppRowSaveService } from './data/app-row-save.service';
import { AppTablesHandler } from './data/app-tables.handler';
import {
  FunctionAdminController,
  FunctionHookController,
  FunctionScreenController,
} from './function/app-function.api';
import {
  AppDataChangedHandler,
  AppFunctionsRemovedHandler,
  AppFunctionsShownHandler,
} from './function/app-function.handler';
import { AppFunctionCallTrimJob, AppFunctionDueJob } from './function/app-function.job';
import { AppFunctionQuery } from './function/app-function.query';
import { AppFunctionService } from './function/app-function.service';
import { FunctionGateController } from './function/fn-gate.api';
import { FunctionCallService } from './function/function-call.service';
import { FunctionModuleGateway } from './function/function-module.gateway';
import { FunctionModuleService } from './function/function-module.service';
import { FunctionRunnerGateway } from './function/function-runner.gateway';
import { FunctionGuard } from './guard/function.guard';
import { MemberGuard } from './guard/member.guard';
import { MemberController } from './member/member.api';
import { MemberQuery } from './member/member.query';
import { MemberService } from './member/member.service';
import { AppNewsOffHandler, NotifyOffHandler } from './member/notify-off.handler';
import { ModerationController } from './moderation/moderation.api';
import { ModerationQuery } from './moderation/moderation.query';
import { ModerationService } from './moderation/moderation.service';
import { ReportAddedHandler } from './moderation/report-added.handler';
import { ReviewQuery } from './moderation/review.query';
import { CommunityCaseTool } from './moderation/review.tool';
import { ReportController } from './report/report.api';
import { ReportService } from './report/report.service';
import {
  StoreTermsAdminController,
  TermsAdminController,
  TermsController,
} from './terms/terms.api';
import { TermsQuery } from './terms/terms.query';
import { TermsService } from './terms/terms.service';
import { TermsDraftGateway } from './terms/terms-draft.gateway';
import { TopicController } from './topic/topic.api';
import { TopicQuery } from './topic/topic.query';
import { TopicService } from './topic/topic.service';

// 커뮤니티 (스토어 3단계, docs/스토어.md 11장): 앱 도메인의 회원 · 글 · 댓글 · 신고, 기본 도메인의 관리(3-1c). 관리자 계정(account)과 표 · 쿠키 · 권한을 나눈다 (원칙 10).
// 앱 플랫폼 (스토어 12장)에서 뜻이 넓어졌다: 커뮤니티 앱만이 아니라 회원을 받는 모든 앱의 회원(12.3)과 앱 데이터(data/, 12.4)를 맡는다.
// 다른 모듈과는 Lookups 'app' · 'community-app' · 'member-app'(blog)과 이벤트로만 잇는다: 나중에 같은 코드에서 진입점만 다른 컨테이너로 뗄 수 있게 (11.2)
@Module({
  providers: [
    { provide: PasswordHasher, useValue: new PasswordHasher() },
    MemberQuery,
    MemberService,
    AccountService,
    AccountMailService,
    StoreJoinService,
    AccountQuery,
    NewsUnsubscribedHandler,
    NotifyOffHandler,
    AppNewsOffHandler,
    MemberGuard,
    TopicQuery,
    TopicService,
    CommentService,
    ReportService,
    ModerationQuery,
    ModerationService,
    ReportAddedHandler,
    CommunityNotices,
    AppDataQuery,
    AppDataArchiveQuery,
    AppDataService,
    AppFileService,
    AppFileQuery,
    AppRowPublishService,
    AppRowPublishCapability,
    AppRowSaveService,
    AppRowSaveCapability,
    AppRowQuery,
    AppRowsTool,
    AppTablesHandler,
    AppRemovedHandler,
    CommunitySettings,
    ReviewQuery,
    CommunityCaseTool,
    CommunityTools,
    TermsQuery,
    TermsService,
    { provide: TermsDraftGateway, useFactory: () => TermsDraftGateway.fromEnv() },
    FunctionGuard,
    FunctionRunnerGateway,
    FunctionModuleGateway,
    FunctionModuleService,
    AppFunctionQuery,
    AppFunctionService,
    FunctionCallService,
    AppFunctionsShownHandler,
    AppFunctionsRemovedHandler,
    AppDataChangedHandler,
    AppFunctionDueJob,
    AppFunctionCallTrimJob,
  ],
  controllers: [
    AccountController,
    MemberController,
    TopicController,
    CommentController,
    ReportController,
    ModerationController,
    AppDataController,
    AppDataAdminController,
    AppFeedController,
    AppRowAdminController,
    AppFileAdminController,
    AppFileMemberController,
    AppFileController,
    TermsController,
    StoreTermsAdminController,
    AccountAdminController,
    StoreJoinController,
    StoreSessionController,
    StoreAccountController,
    TermsAdminController,
    FunctionScreenController,
    FunctionHookController,
    FunctionAdminController,
    FunctionGateController,
  ],
  exports: [CommunityTools],
})
export class CommunityModule implements OnModuleInit {
  /** 앱 도메인에서 여는 경로: /api/community 아래, 관리자 경로(admin/)만 빼고 쓰기까지 */
  static readonly MEMBER_PATHS = /^\/api\/community\/(?!admin(?:\/|$))/;
  /** 스토어 가입 · 공통 약관: 공통 앱 도메인에서도 연다 (2026-11-27, 앱마다의 도메인에서는 StorePlace가 404) */
  static readonly STORE_PATHS = /^\/api\/store\//;
  // 앱 함수 (docs/앱함수.md)의 함수 칸 입구(api/fn) · 웹훅(api/fn-hooks)은 기본 도메인에만 둔다 (여기 적지 않아 앱 도메인에는 404)

  constructor(
    private readonly gate: HostGate,
    private readonly workers: CoreWorkers,
    private readonly reported: ReportAddedHandler,
    private readonly tables: AppTablesHandler,
    private readonly rowPublish: AppRowPublishCapability,
    private readonly rowSave: AppRowSaveCapability,
    private readonly rowQuery: AppRowQuery,
    private readonly capabilities: CapabilityRegistry,
    private readonly removed: AppRemovedHandler,
    private readonly lookups: Lookups,
    private readonly data: AppDataQuery,
    private readonly archive: ArchiveQuery,
    private readonly dataArchive: AppDataArchiveQuery,
    private readonly unsubscribed: NewsUnsubscribedHandler,
    private readonly notifyOff: NotifyOffHandler,
    private readonly appNewsOff: AppNewsOffHandler,
    private readonly memberQuery: MemberQuery,
    private readonly accountQuery: AccountQuery,
    private readonly functionsShown: AppFunctionsShownHandler,
    private readonly functionsRemoved: AppFunctionsRemovedHandler,
    private readonly dataChanged: AppDataChangedHandler,
    private readonly functionDue: AppFunctionDueJob,
    private readonly callTrim: AppFunctionCallTrimJob,
    private readonly functions: AppFunctionService,
    private readonly rotation: SecretRotation,
    private readonly blobs: BlobStore,
    private readonly fileQuery: AppFileQuery,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('community', events);
    this.gate.openPaths([CommunityModule.MEMBER_PATHS, CommunityModule.STORE_PATHS], true);
    // 신고가 쌓이면 임시로 가린다 (3-1c)
    this.workers.on(ReportAddedHandler.TOPIC, this.reported);
    // 앱의 보이는 버전이 바뀌면 그 버전이 선언한 표에 맞춘다 (앱 데이터, 스토어 12.4)
    this.workers.on(AppTablesHandler.TOPIC, this.tables);
    // 공개하는 표의 줄 공개 승인 (2026-12-01, 동작 app.row.publish)
    // 줄 공개는 능력으로 (Moida 2 S1): 승인되면 task가 runApproved를 부른다
    this.capabilities.register(this.rowPublish);
    // 공개하는 표에 임시 줄 쓰기 (Moida 2 S5a, 블로그 → 앱): 효과 write라 바로 쓴다
    this.capabilities.register(this.rowSave);
    // 앱 표의 글 (Moida 2 S5c, 블로그 → 앱): 공개한 줄의 주소(메일 플러그인) · 작업들이 만든 임시 줄(task의 결과 카드)
    this.lookups.provide('row-public', (a, ids) => this.rowQuery.publicPaths(a, ids));
    this.lookups.provide('task-rows', (a, ids) => this.rowQuery.taskDrafts(a, ids));
    this.lookups.provide('task-row-revisions', (a, ids) =>
      this.rowQuery.taskDraftRevisions(a, ids),
    );
    // 남은 회원 · 앱 데이터 (2026-11-23): blog가 앱을 지우기 전에 묻는다. 회원이 있으면 지우지 않고,
    // 앱 데이터는 관리자가 함께 지우기로 했을 때만 지운다 (2026-11-27). 지운 앱의 표는 아래 handler가 치운다
    this.lookups.provide('app-members', (a, ids) => this.data.heldMembers(a, ids));
    this.lookups.provide('app-rows', (a, ids) => this.data.heldRows(a, ids));
    this.workers.on(AppRemovedHandler.TOPIC, this.removed);
    // 앱 표의 그림 (S5 남은 일, 칸 종류 file): 앱이 받은 파일은 줄이 있는 동안 지우지 않는다
    this.blobs.registerUse(['community.app_files.blob_hash'], (a, h) =>
      this.fileQuery.usedBlobs(a, h),
    );
    // 보관 형식의 앱 데이터 (Moida 2 S5 남은 일): 표 · 줄을 내보내고, 복원은 앱(blog) 뒤에
    this.archive.register('community', (actor) => this.dataArchive.files(actor));
    this.archive.registerRestore('community', (files) => AppDataRestore.read(files), ['blog']);
    // 소식 메일 (2026-11-27): 동의한 계정의 주소는 메일 플러그인이 이벤트를 받을 때만 묻고, 해지 링크로 끊으면 동의를 지운다
    this.lookups.provide('news-address', (a, ids) => this.accountQuery.newsAddresses(a, ids));
    this.workers.on(NewsUnsubscribedHandler.TOPIC, this.unsubscribed);
    // 회원 알림 메일 (2026-11-29): 받기로 한 회원의 주소는 메일 플러그인이 보낼 때만 묻고, 해지 링크로 끊으면 받기를 끈다
    this.lookups.provide('member-address', (a, ids) => this.memberQuery.notifyAddresses(a, ids));
    this.workers.on(NotifyOffHandler.TOPIC, this.notifyOff);
    // 앱 소식 메일 (2026-12-01): 소식을 켠 회원의 주소는 서버 자신에게만, 해지 링크로 끊으면 받기를 끈다
    this.lookups.provide('member-news-address', (a, ids) => this.memberQuery.newsAddresses(a, ids));
    this.workers.on(AppNewsOffHandler.TOPIC, this.appNewsOff);
    // 앱 구독자 탭 (2026-12-01): 회원 id → 닉네임, 관리자 · 서버 자신에게만 (메일 플러그인이 구독자 줄에 이름을 붙인다)
    this.lookups.provide('member-name', (a, ids) => this.memberQuery.nicknames(a, ids));
    // 앱 함수 (docs/앱함수.md, 원칙 11): 보이는 버전의 함수에 맞추기 · 지운 앱 치우기 · 데이터 이벤트 · 스케줄 · 기록 보관 기간 · 비밀값 다시 잠그기
    this.workers.on(AppFunctionsShownHandler.TOPIC, this.functionsShown);
    this.workers.on(AppFunctionsRemovedHandler.TOPIC, this.functionsRemoved);
    this.workers.on(AppDataChangedHandler.TOPIC, this.dataChanged);
    this.workers.due(this.functionDue);
    this.workers.every(this.callTrim, AppFunctionCallTrimJob.EVERY_MS);
    this.rotation.register('community.app_secrets', (actor) => this.functions.resealSecrets(actor));
  }
}
