import { Logger } from '@nestjs/common';
import { DomainError, type SocketChannel, type SocketLink } from '../../platform';
import { CheckStateInput } from '../check/check.input';
import type { CheckService } from '../check/check.service';
import { CodeStateInput } from '../code/code.input';
import type { CommandQuery } from '../command/command.query';
import { HelloInput, HubHaltInput, HubPauseInput, HubStateInput } from '../computer/hub.input';
import type { HubService } from '../computer/hub.service';
import type { DirectAlertService } from '../direct/direct-alert.service';
import { HubDirectInput } from '../direct/hub-direct.input';
import type { HubDirectService } from '../direct/hub-direct.service';
import { FlowNewInput, FlowStateInput } from '../flow/site-flow.input';
import type { SiteFlowService } from '../flow/site-flow.service';
import { HubGithubStateInput } from '../github/hub-github.input';
import type { HubGithubService } from '../github/hub-github.service';
import { GrantAnswerInput, GrantIdInput, GrantInput } from '../grant/hub-grant.input';
import type { HubGrantService } from '../grant/hub-grant.service';
import { HubL2AskInput } from '../l2/hub-l2.input';
import type { HubL2Service } from '../l2/hub-l2.service';
import type { AppFeatureQuery } from '../note/app-feature.query';
import { AppTrailInput } from '../note/app-note.input';
import type { AppNoteQuery } from '../note/app-note.query';
import type { AppNoteService } from '../note/app-note.service';
import type { PushService } from '../push/push.service';
import { ScriptEventInput, ScriptLocalInput } from '../script/script.input';
import type { ScriptService } from '../script/script.service';
import { HubSessionsStateInput } from '../sessions/hub-sessions.input';
import type { HubSessionsService } from '../sessions/hub-sessions.service';
import { ShareIdInput } from '../share/hub-share.input';
import type { HubShareService } from '../share/hub-share.service';
import { SiteApiInput, SiteApiOffInput } from '../site/site-api.input';
import type { SiteApiQuery } from '../site/site-api.query';
import type { SiteApiService } from '../site/site-api.service';
import { WatchStateInput } from '../watch/reply-watch.input';
import type { ReplyWatchService } from '../watch/reply-watch.service';
import { RepoStateInput, WorkspaceStateInput } from '../workspace/workspace.input';
import type { WorkspaceService } from '../workspace/workspace.service';
import { HubLinks } from './hub-links';
import { HubMessageInput } from './hub-message.input';
import type { HubRelay } from './hub-relay';

/** 허브 연결 하나를 맡는 서비스들 (HubModule이 한 번 모아 둔다) */
export interface HubSocketServices {
  readonly hubs: HubService;
  readonly grants: HubGrantService;
  readonly shares: HubShareService;
  readonly scripts: ScriptService;
  readonly links: HubLinks;
  readonly relay: HubRelay;
  readonly l2: HubL2Service;
  readonly commands: CommandQuery;
  readonly sessions: HubSessionsService;
  readonly direct: HubDirectService;
  readonly alerts: DirectAlertService;
  readonly github: HubGithubService;
  readonly workspaces: WorkspaceService;
  readonly notes: AppNoteService;
  readonly noteQuery: AppNoteQuery;
  readonly features: AppFeatureQuery;
  readonly checks: CheckService;
  readonly pushes: PushService;
  readonly watches: ReplyWatchService;
  readonly sites: SiteApiService;
  readonly siteQuery: SiteApiQuery;
  readonly flows: SiteFlowService;
}

// 허브 앱의 웹소켓 연결 하나 (H1 2026-12-17, docs/허브.md 4장). 진입 계층: 메시지 하나 → Input → 서비스 메서드 하나.
// 첫 메시지는 hello여야 한다. 그 뒤 event · script.local(앱의 로컬 MCP 기록, M3) · pause · halt(멈춤 단축키, H4h) · grant.off · share.off(허락 거두기, O5b) · state · l2.ask(서버의 빠른 모델, T2) · sessions.state(세션 탭, L1) · direct.state(사람이 직접 연 세션 · 고친 파일, 5p-4 · 5p-6) · repo.state · workspace.state(작업 공간, O2) · code.state(코드 화면, O3) · app.trail(화면을 보며 한 일의 자취, V3b) · check.state(후보의 테스트, O4c) · watch.state(답장 지켜보기, V5b) · site.api(배운 읽기 API, 8o장) · flow.state · flow.new(켜 둔 사이트의 새것, 8p장). 잘못된 메시지는 error로 답하고 연결은 둔다
export class HubSocket implements SocketChannel {
  private readonly log = new Logger('허브');
  private hubId: string | null = null;
  private quiet: (() => void) | null = null;
  private gone = false;

  constructor(
    private readonly link: SocketLink,
    private readonly services: HubSocketServices,
  ) {}

  async message(raw: Readonly<Record<string, unknown>>): Promise<void> {
    let id: string | null = null;
    try {
      const msg = HubMessageInput.from(raw);
      id = msg.id;
      if (this.hubId === null) {
        if (msg.type !== 'hello') {
          this.link.close('hello부터 보내 주세요');
          return;
        }
        await this.hello(msg.data);
        return;
      }
      await this.dispatch(this.hubId, msg);
    } catch (error) {
      if (!(error instanceof DomainError)) {
        this.log.error(`허브 메시지 처리가 멈췄어요: ${(error as Error).message}`);
        this.link.send(HubLinks.envelope('error', { re: id, code: 'internal' }));
        return;
      }
      this.link.send(HubLinks.envelope('error', { re: id, ...(error.toJSON() as object) }));
    }
  }

  closed(): void {
    const hubId = this.hubId;
    this.gone = true;
    this.quiet?.();
    if (hubId === null) return;
    this.services.links.detach(hubId, this.link);
    this.services.github.left(hubId);
    this.services.alerts.left(hubId);
    this.services.hubs.left(this.link.actor, hubId).catch((error: Error) => {
      this.log.warn(`허브 끊김을 적지 못했어요: ${error.message}`);
    });
    this.services.direct.left(this.link.actor).catch((error: Error) => {
      this.log.warn(`겹친 세션을 다시 알리지 못했어요: ${error.message}`);
    });
  }

  private async hello(data: Readonly<Record<string, unknown>>): Promise<void> {
    const { hubs, scripts, links } = this.services;
    const hello = HelloInput.from(data);
    const hubId = await hubs.hello(this.link.actor, hello);
    this.hubId = hubId;
    links.attach(hubId, this.link);
    links.noteParts(hubId, hello.parts);
    links.noteChecks(hubId, hello.checks);
    links.noteShares(hubId, hello.shares);
    links.noteConfirms(hubId, hello.columns.confirms === true);
    links.noteTakes(hubId, hello.takes);
    links.noteFollows(hubId, hello.follows);
    links.noteFeatures(hubId, hello.featuresVersion !== null);
    links.send(hubId, 'welcome', { hubId });
    await hubs.pushState(this.link.actor, hubId);
    // 명령 책 (T8c): 허브가 든 판과 다를 때만
    const book = await this.services.commands.hubBook(this.link.actor, hubId);
    if (book.version !== hello.commandsVersion) links.send(hubId, 'commands', book.toJSON());
    // 앱별 사용법 (V3b): 사용법을 아는 앱에만, 든 판과 다를 때만
    if (hello.notesVersion !== null) {
      const notes = await this.services.noteQuery.hubNotes(this.link.actor, hubId);
      if (notes.version !== hello.notesVersion) links.send(hubId, 'notes', notes.toJSON());
    }
    // 기능 카드 (V5c)
    if (hello.featuresVersion !== null) {
      const cards = await this.services.features.hubFeatures(this.link.actor, hubId);
      if (cards.version !== hello.featuresVersion) links.sendFeatures(hubId, cards.toJSON());
    }
    // 배운 읽기 API (8o장)
    if (hello.apisVersion !== null) {
      const apis = await this.services.siteQuery.hubApis(this.link.actor, hubId);
      if (apis.version !== hello.apisVersion) links.send(hubId, 'apis', apis.toJSON());
    }
    await scripts.resend(this.link.actor, hubId);
    // 답장 지켜보기 (V5b): 앱이 들고 있지 않은 것은 끝난 것이다. 모르는 옛 앱이면 연 것도 없다
    await this.services.watches.greet(this.link.actor, hubId, hello.watches);
    await this.services.flows.greet(this.link.actor, hubId, hello.flows);
    this.quiet = await this.services.relay.listen(hubId, () => {
      this.woken(hubId).catch((error: Error) => {
        this.log.warn(`앱에 보낼 것을 보내지 못했어요: ${error.message}`);
      });
    });
    if (this.gone) this.quiet();
    await this.resend(hubId);
  }

  /** 에이전트 프로세스가 표를 바꿨다 (HubRelay): 내보낸 사람의 허락도 거기서 거둔다 (O5b) */
  private async woken(hubId: string): Promise<void> {
    if (this.services.links.shares(hubId))
      await this.services.hubs.pushState(this.link.actor, hubId);
    await this.resend(hubId);
  }

  /** 표에서 기다리는 것을 보낸다: 다시 붙었을 때 · 에이전트 프로세스가 알렸을 때 (HubRelay) */
  private async resend(hubId: string): Promise<void> {
    await this.services.scripts.stopAgain(this.link.actor, hubId);
    await this.services.workspaces.resend(this.link.actor, hubId);
    await this.services.checks.resend(this.link.actor, hubId);
    await this.services.pushes.resend(this.link.actor, hubId);
    await this.services.flows.resend(this.link.actor, hubId);
  }

  private async told(hubId: string, input: HubDirectInput): Promise<void> {
    await this.services.direct.note(this.link.actor, hubId, input);
    this.services.alerts.heard(this.link.actor, hubId, input.items);
  }

  private async dispatch(hubId: string, msg: HubMessageInput): Promise<void> {
    const actor = this.link.actor;
    const { hubs, grants, scripts } = this.services;
    switch (msg.type) {
      case 'event':
        return scripts.event(actor, hubId, ScriptEventInput.from(msg.data));
      case 'script.local':
        return scripts.local(actor, hubId, ScriptLocalInput.from(msg.data));
      case 'pause':
        await hubs.pause(actor, HubPauseInput.from(hubId, msg.data));
        return;
      case 'halt':
        return hubs.halt(actor, HubHaltInput.from(hubId, msg.data));
      case 'grant.off':
        await grants.localOff(actor, hubId, GrantIdInput.fromHub(msg.data));
        return;
      case 'grant.answer':
        await grants.answer(actor, hubId, GrantAnswerInput.fromHub(msg.data));
        return;
      case 'grant.give':
        await grants.give(actor, GrantInput.fromHub(hubId, msg.data));
        return;
      case 'share.off':
        return this.services.shares.localOff(actor, hubId, ShareIdInput.fromHub(msg.data));
      case 'state': {
        const state = HubStateInput.from(msg.data);
        if (state.userIdleS !== null) {
          this.services.links.noteIdle(hubId, state.userIdleS);
          this.services.alerts.touched(actor, hubId, state.userIdleS);
        }
        return hubs.state(actor, hubId, state);
      }
      case 'sessions.state':
        return this.services.sessions.note(actor, hubId, HubSessionsStateInput.from(msg.data));
      case 'direct.state':
        return this.told(hubId, HubDirectInput.from(msg.data));
      case 'github.state':
        return this.services.github.note(actor, hubId, HubGithubStateInput.from(msg.data));
      case 'repo.state': {
        const { re, repo } = RepoStateInput.from(msg.data);
        return this.services.links.answer(hubId, re, repo);
      }
      case 'workspace.state':
        return this.services.workspaces.settled(actor, hubId, WorkspaceStateInput.from(msg.data));
      case 'code.state': {
        const state = CodeStateInput.from(msg.data);
        return this.services.links.answer(hubId, state.re, state);
      }
      case 'app.trail':
        return this.services.notes.ended(actor, hubId, AppTrailInput.from(msg.data));
      case 'check.state':
        return this.services.checks.settled(actor, hubId, CheckStateInput.from(msg.data));
      case 'watch.state':
        return this.services.watches.report(actor, hubId, WatchStateInput.from(msg.data));
      case 'site.api':
        return this.services.sites.save(actor, hubId, SiteApiInput.from(msg.data));
      case 'site.api.off':
        return this.services.sites.remove(actor, hubId, SiteApiOffInput.from(msg.data));
      case 'flow.state':
        return this.services.flows.report(actor, hubId, FlowStateInput.from(msg.data));
      case 'flow.new':
        return this.services.flows.arrived(actor, hubId, FlowNewInput.from(msg.data));
      case 'l2.ask':
        return this.services.l2.ask(actor, hubId, msg.id, HubL2AskInput.from(msg.data));
      case 'hello':
        this.link.send(HubLinks.envelope('error', { re: msg.id, code: 'already_hello' }));
        return;
    }
  }
}
