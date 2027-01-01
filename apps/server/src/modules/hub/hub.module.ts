import { Module, type OnModuleInit } from '@nestjs/common';
import { DriveModule } from '../drive';
import {
  BlobStore,
  ChatFollows,
  CoreWorkers,
  EventCatalog,
  HubDevices,
  HubFolders,
  HubRepos,
  SocketGate,
} from '../platform';
import { CheckController } from './check/check.api';
import { CheckHandler } from './check/check.handler';
import { CheckQuery } from './check/check.query';
import { CheckService } from './check/check.service';
import { CheckCommandController } from './check-command/check-command.api';
import { CheckCommandQuery } from './check-command/check-command.query';
import { CheckCommandService } from './check-command/check-command.service';
import { CodeController } from './code/code.api';
import { CodeQuery } from './code/code.query';
import { CodeService } from './code/code.service';
import { CodeLink } from './code/code-link';
import { CommandController } from './command/command.api';
import { CommandQuery } from './command/command.query';
import { CommandService } from './command/command.service';
import { CommandEndHandler } from './command/command-end.handler';
import { Hub } from './computer/hub';
import { HubController } from './computer/hub.api';
import { HubQuery } from './computer/hub.query';
import { HubService } from './computer/hub.service';
import { DirectAlertService } from './direct/direct-alert.service';
import { HubDirectController } from './direct/hub-direct.api';
import { HubDirectQuery } from './direct/hub-direct.query';
import { HubDirectService } from './direct/hub-direct.service';
import { FlowSwitchedHandler } from './flow/flow-switched.handler';
import { SiteFlowController } from './flow/site-flow.api';
import { SiteFlowQuery } from './flow/site-flow.query';
import { SiteFlowService } from './flow/site-flow.service';
import { GithubBoard } from './github/github-board';
import { HubGithubController } from './github/hub-github.api';
import { HubGithubQuery } from './github/hub-github.query';
import { HubGithubService } from './github/hub-github.service';
import { HubGrantController } from './grant/hub-grant.api';
import { HubGrantService } from './grant/hub-grant.service';
import events from './hub.events.json';
import { HubNotices } from './hub-notices';
import { HubTools } from './hub-tools';
import { HubL2Service } from './l2/hub-l2.service';
import { HubL2Board } from './l2/hub-l2-board';
import { HubLinks } from './link/hub-links';
import { HubRelay } from './link/hub-relay';
import { HubSocket } from './link/hub-socket';
import { MySiteController } from './my-site/my-site.api';
import { MySiteService } from './my-site/my-site.service';
import { AppFeatureController } from './note/app-feature.api';
import { AppFeatureQuery } from './note/app-feature.query';
import { AppFeatureService } from './note/app-feature.service';
import { AppNoteController } from './note/app-note.api';
import { AppNoteQuery } from './note/app-note.query';
import { AppNoteService } from './note/app-note.service';
import { AppOutcomeQuery } from './note/app-outcome.query';
import { PageShotController } from './page-shot/page-shot.api';
import { PageShotQuery } from './page-shot/page-shot.query';
import { PageShotService } from './page-shot/page-shot.service';
import { PushService } from './push/push.service';
import { PushDesk } from './push/push-desk';
import { ScriptController } from './script/script.api';
import { ScriptQuery } from './script/script.query';
import { ScriptService } from './script/script.service';
import { ScriptTaskHandler } from './script/script-task.handler';
import { HubSessionsController } from './sessions/hub-sessions.api';
import { HubSessionsQuery } from './sessions/hub-sessions.query';
import { HubSessionsService } from './sessions/hub-sessions.service';
import { HubShareController } from './share/hub-share.api';
import { HubShareService } from './share/hub-share.service';
import { MemberSharesHandler } from './share/member-shares.handler';
import { ShareRequestController } from './share/share-request.api';
import { ShareRequestQuery } from './share/share-request.query';
import { SiteApiQuery } from './site/site-api.query';
import { SiteApiService } from './site/site-api.service';
import { HubTransferController } from './transfer/hub-transfer.api';
import { HubTransferQuery } from './transfer/hub-transfer.query';
import { HubTransferService } from './transfer/hub-transfer.service';
import { ReplyWatchController } from './watch/reply-watch.api';
import { ReplyWatchQuery } from './watch/reply-watch.query';
import { ReplyWatchService } from './watch/reply-watch.service';
import { WorkspaceController } from './workspace/workspace.api';
import { WorkspaceHandler } from './workspace/workspace.handler';
import { WorkspaceQuery } from './workspace/workspace.query';
import { WorkspaceService } from './workspace/workspace.service';
import { WorkspaceCloseHandler } from './workspace/workspace-close.handler';
import { WorkspaceGatherHandler } from './workspace/workspace-gather.handler';

// 허브 (H1 2026-12-17, docs/허브.md): 사람 컴퓨터마다 깐 Moida 앱. 서버는 허브 · 권한 · 맡긴 스크립트를 들고,
// 허브는 웹소켓 /api/hub(Bearer 기기 토큰, 허브 프로필)로 붙는다. 연결은 이 프로세스 메모리(HubLinks)에만 있다
@Module({
  imports: [DriveModule],
  controllers: [
    HubController,
    HubGrantController,
    MySiteController,
    HubShareController,
    ShareRequestController,
    ScriptController,
    HubTransferController,
    CommandController,
    HubSessionsController,
    HubDirectController,
    HubGithubController,
    WorkspaceController,
    CodeController,
    CheckController,
    CheckCommandController,
    AppNoteController,
    AppFeatureController,
    ReplyWatchController,
    PageShotController,
    SiteFlowController,
  ],
  providers: [
    HubLinks,
    HubRelay,
    HubL2Board,
    HubL2Service,
    HubSessionsService,
    HubSessionsQuery,
    HubDirectService,
    DirectAlertService,
    HubDirectQuery,
    GithubBoard,
    HubGithubService,
    HubGithubQuery,
    HubNotices,
    HubQuery,
    HubService,
    HubGrantService,
    HubShareService,
    ShareRequestQuery,
    MemberSharesHandler,
    ScriptQuery,
    ScriptService,
    HubTransferQuery,
    HubTransferService,
    PageShotQuery,
    PageShotService,
    CommandQuery,
    CommandService,
    CommandEndHandler,
    ScriptTaskHandler,
    WorkspaceQuery,
    WorkspaceService,
    WorkspaceHandler,
    WorkspaceGatherHandler,
    WorkspaceCloseHandler,
    CheckCommandQuery,
    CheckCommandService,
    CheckQuery,
    CheckService,
    CheckHandler,
    PushService,
    CodeLink,
    CodeQuery,
    CodeService,
    AppNoteQuery,
    AppOutcomeQuery,
    AppNoteService,
    AppFeatureQuery,
    AppFeatureService,
    ReplyWatchQuery,
    ReplyWatchService,
    MySiteService,
    SiteApiQuery,
    SiteApiService,
    SiteFlowQuery,
    SiteFlowService,
    FlowSwitchedHandler,
    HubTools,
    ...HubTools.PROVIDERS,
  ],
  exports: [HubTools],
})
export class HubModule implements OnModuleInit {
  static readonly PATH = '/api/hub';

  constructor(
    private readonly sockets: SocketGate,
    private readonly hubs: HubService,
    private readonly grants: HubGrantService,
    private readonly shares: HubShareService,
    private readonly scripts: ScriptService,
    private readonly links: HubLinks,
    private readonly relay: HubRelay,
    private readonly blobs: BlobStore,
    private readonly transfers: HubTransferQuery,
    private readonly shots: PageShotQuery,
    private readonly l2: HubL2Service,
    private readonly devices: HubDevices,
    private readonly folders: HubFolders,
    private readonly repos: HubRepos,
    private readonly query: HubQuery,
    private readonly workers: CoreWorkers,
    private readonly commandEnd: CommandEndHandler,
    private readonly scriptTask: ScriptTaskHandler,
    private readonly commands: CommandQuery,
    private readonly sessions: HubSessionsService,
    private readonly direct: HubDirectService,
    private readonly alerts: DirectAlertService,
    private readonly github: HubGithubService,
    private readonly workspaces: WorkspaceService,
    private readonly copies: WorkspaceQuery,
    private readonly copyAsked: WorkspaceHandler,
    private readonly copyGather: WorkspaceGatherHandler,
    private readonly copyClose: WorkspaceCloseHandler,
    private readonly notes: AppNoteService,
    private readonly noteQuery: AppNoteQuery,
    private readonly features: AppFeatureQuery,
    private readonly checks: CheckService,
    private readonly checkQuery: CheckQuery,
    private readonly checkAsked: CheckHandler,
    private readonly memberShares: MemberSharesHandler,
    private readonly pushes: PushService,
    private readonly follows: ChatFollows,
    private readonly watches: ReplyWatchService,
    private readonly sites: SiteApiService,
    private readonly siteQuery: SiteApiQuery,
    private readonly flows: SiteFlowService,
    private readonly flowSwitched: FlowSwitchedHandler,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('hub', events);
    // 명령 책의 피드백 (T8b): 끝난 스크립트를 세고 큐에 넣는다
    this.workers.on(CommandEndHandler.TOPIC, this.commandEnd);
    // 끝났거나 멈춘 일이 맡긴 스크립트도 멈춘다
    for (const topic of ScriptTaskHandler.TOPICS) this.workers.on(topic, this.scriptTask);
    // 옮긴 파일 (H3b): 7일 안의 것만 쓰는 것으로 센다
    this.blobs.registerUse(['hub.transfers.blob_hash'], (actor, hashes) =>
      this.transfers.usedBlobs(actor, hashes),
    );
    this.blobs.registerUse(['hub.page_shots.blob_hash'], (actor, hashes) =>
      this.shots.usedBlobs(actor, hashes),
    );
    // 허브 앱에서 바로 시키기 (T7): 허브 기기가 연 대화의 대상 컴퓨터
    this.devices.register({
      hubOf: (actor) => this.query.ownId(actor),
      working: (hubId, tool) => this.links.working(hubId, tool),
    });
    // 작업 폴더 (L1): 대화가 고른 폴더를 그 컴퓨터의 파일 권한이 덮는지
    this.folders.register({
      granted: (actor, hubId) => this.query.folders(actor, hubId),
      owned: (spaceId, hubId) => this.query.owned(spaceId, hubId),
      assertCopyRoom: (actor, hubId, more) => this.copies.assertRoom(actor, hubId, more),
      splits: (hubId) => this.links.splits(hubId),
      canSplit: (hubId) => this.query.canSplit(hubId),
      assertChecks: (actor, parentId) => this.checkQuery.assertReady(actor, parentId),
      copyPath: (spaceId, id) => this.copies.pathOf(spaceId, id),
      checkOf: (spaceId, id) => this.checkQuery.lastOf(spaceId, id),
    });
    // 세션 이어받기 (O5c): 남의 폴더는 원격에 올라간 만큼의 수만
    // CI 실패를 고친 커밋 올리기 (O6a)
    this.follows.registerPushes(new PushDesk(this.relay));
    this.repos.register({
      assertTakes: (hubId) => this.copies.assertTakes(hubId),
      ofDevice: (spaceId, deviceId) => this.query.ofDevice(spaceId, deviceId),
      shipOf: (hubId, path, branch) => this.copies.shipOf(hubId, path, branch),
      sameRepo: (actor, hubId, paths, repo) => this.copies.sameRepo(actor, hubId, paths, repo),
      reasonsOf: (actor, hubId, paths) => this.copies.reasonsOf(actor, hubId, paths),
    });
    // 작업 공간 (O2): 새 대화가 청한 사본
    this.workers.on(WorkspaceHandler.TOPIC, this.copyAsked);
    // 나눠 맡기기 (O4a): 끝난 나눈 일을 세션의 사본에 합친다
    this.workers.on(WorkspaceGatherHandler.TOPIC, this.copyGather);
    this.workers.on(WorkspaceCloseHandler.TOPIC, this.copyClose);
    // 내보낸 팀원이 받은 허락 (O5b)
    this.workers.on(MemberSharesHandler.TOPIC, this.memberShares);
    // 후보마다 같은 테스트 (O4c)
    this.workers.on(CheckHandler.TOPIC, this.checkAsked);
    // 새것 자동화를 웹에서 켜고 끔 (8p장)
    this.workers.on(FlowSwitchedHandler.TOPIC, this.flowSwitched);
    const services = {
      hubs: this.hubs,
      grants: this.grants,
      shares: this.shares,
      scripts: this.scripts,
      links: this.links,
      relay: this.relay,
      l2: this.l2,
      commands: this.commands,
      sessions: this.sessions,
      direct: this.direct,
      alerts: this.alerts,
      github: this.github,
      workspaces: this.workspaces,
      notes: this.notes,
      noteQuery: this.noteQuery,
      features: this.features,
      checks: this.checks,
      pushes: this.pushes,
      watches: this.watches,
      sites: this.sites,
      siteQuery: this.siteQuery,
      flows: this.flows,
    };
    this.sockets.channel(HubModule.PATH, 'bearer', async (link) => {
      Hub.deviceOf(link.actor);
      return new HubSocket(link, services);
    });
  }
}
