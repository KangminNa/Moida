import { BasePlugin, type PluginContext } from '../../../apps/server/src/plugin-api';
import { AskPageReads, KeepPageRead, PageReadResults, ReadShot } from './agent-reads';
import { SaveRequests } from './api-tools';
import { ApprovalDecided, TaskSettled } from './approvals';
import { BrowserJob, LoginNeeded } from './browse';
import { ClickDetail, ListClicks } from './click-reads';
import { HoldClick, ManualClick, NextClick, SaveClick } from './clicks';
import { GuardSiteDelegation } from './delegate-guard';
import { HelpNeeded } from './helps';
import { SaveBuild } from './integration-build';
import {
  BuildIntegration,
  DeleteIntegration,
  EnableIntegration,
  IntegrationDetail,
  ListIntegrations,
  RebuildIntegration,
  TurnOffIntegration,
} from './integrations';
import { LiveBrowser } from './live';
import { JobLive, LiveScreens, LiveScreensStream, OwnTab } from './live-ops';
import { LoginCard, NextLogin, SaveLogin, SendLogin } from './login-card';
import { LoginInbox } from './login-inbox';
import { OriginsNeeded } from './origins';
import { HoldPlan } from './plans';
import { NextPress, PressResult, RequestPress, SavePress } from './presses';
import { ListReads, PendingReads, RequestRead, SaveRead } from './reads';
import { DismissSuggestion, ListSuggestions } from './repeats';
import { ReviewMaterial, SaveReview } from './reviews';
import { NextRun, SaveRun } from './run-queue';
import { ScreenControl, ScreenRead, ScreenStreamRead } from './screen';
import { BrowserScreenGateway } from './screen.gateway';
import { ScreenCastGateway } from './screen-cast.gateway';
import { ScreenClear } from './screen-clear';
import { ScreenFilesPut } from './screen-files';
import { ScreenSite } from './screen-site';
import { ScreenText } from './screen-text';
import { ListShots, SaveShot, ShotDetail } from './shots';
import { SiteResult, SiteRun, SiteTools } from './site-runs';
import {
  AgentSites,
  ClearSession,
  CreateSite,
  DeleteSite,
  ListSites,
  RequestBrowse,
  UpdateSite,
} from './sites';
import { ManualRun } from './write-runs';

// 첫 기능 패키지: 서버 브라우저를 쓰는 일 (docs/브라우저.md).
//   탭 읽기: 관리자가 고른 주소를 러너가 탭으로 열어 읽고 남긴다 (AI 없음)
//   브라우저 에이전트: 등록한 사이트(로그인된 프로필)에서 서버 러너의 AI가 일한다 (둘러보기는 2026-12-06 B4에 없앴다).
//     AI는 마지막 버튼 앞에서 멈추고, 러너(AI 없음)가 버튼 · 지문 · 화면을 붙잡아 결재를 올린다. 승인되면 러너가
//     같은 페이지 · 같은 버튼인지 다시 보고 누른다 (결재된 클릭). 로그인이 풀려 있으면 "로그인 필요" 결재로 기다린다
//   단계 화면: AI가 단계마다 찍은 화면과 러너가 찍은 화면을 작업에 남긴다
//   화면: 콘솔에서 서버 브라우저를 그림으로 보고 클릭 · 입력을 보낸다 (CDP 중계, HTTPS만). 사이트 세션 · 쿠키 · 캐시 지우기
//   사이트 도구 (2026-11-16 MCP 2단계): 되풀이하는 읽기 일을 Playwright 코드로 굳히고(integrations · integration-build),
//     에이전트가 site_run으로 부르면 서버 러너가 AI 없이 돌린다 (site-runs · run-queue).
//     MCP 3단계: 고장 자동 고치기(run-queue), 되풀이되는 일 제안(repeats), 쓰기 도구의 결재(write-runs) · 검토자 짝(reviews)
// 코어를 고치지 않고 자기 표(browser_tabs) · API(/api/p/browser-tabs/…) · MCP 도구 · 콘솔 메뉴를 갖는다.
export default class BrowserTabsPlugin extends BasePlugin {
  register(moida: PluginContext): void {
    // 위임 지킴이 (플러그인 API 0.9): 켜진 사이트 도구가 있는 사이트의 browse 위임은 도구를 먼저 쓰게 거절한다
    moida.guardDelegate('browser_site', new GuardSiteDelegation());
    const screen = new BrowserScreenGateway();
    const cast = new ScreenCastGateway(screen);
    // 로그인 카드의 값: 이 프로세스의 메모리에만 (DB에 남기지 않는다, 2026-11-19)
    const logins = new LoginInbox();
    // 사람이 쓰는 중 · 도는 사이트 일의 탭 (서버 메모리, 2026-11-30)
    const live = new LiveBrowser();
    const siteLimit = Math.min(
      Math.max(Number(moida.settings().get('siteConcurrency') ?? '3') || 3, 1),
      6,
    );
    // 고장 난 사이트 도구를 하루 한 번 저절로 다시 굳히는가 (설정 autoRepair, 기본 켬)
    const autoRepair = moida.settings().get('autoRepair') !== 'false';
    // 사이트 일에서 기록한 API로 사이트 도구를 저절로 만드는가 (설정 autoApiTools, 기본 켬, 2026-11-19 B3)
    const autoApiTools = moida.settings().get('autoApiTools') !== 'false';
    // 되풀이되는 읽기 일을 묻지 않고 사이트 도구로 굳히는가 (설정 autoRepeatTools, 기본 켬, 2026-11-24). 싫은 도구는 관리자가 지운다
    const autoRepeatTools = moida.settings().get('autoRepeatTools') !== 'false';
    for (const operation of [
      new ListReads(),
      new RequestRead(),
      new PendingReads(logins, siteLimit),
      new SaveRead(),
      new AskPageReads(),
      new PageReadResults(),
      new KeepPageRead(),
      new ReadShot(),
      new ListSites(),
      new AgentSites(),
      new CreateSite(),
      new UpdateSite(),
      new DeleteSite(),
      new RequestBrowse(),
      new ClearSession(screen),
      new ScreenClear(screen),
      new ScreenSite(),
      new BrowserJob(autoRepeatTools),
      new LoginNeeded(),
      new OriginsNeeded(),
      new HelpNeeded(),
      new LoginCard(logins),
      new SendLogin(logins),
      new NextLogin(logins),
      new SaveLogin(logins),
      new HoldClick(),
      new NextClick(),
      new SaveClick(),
      new HoldPlan(),
      new RequestPress(),
      new PressResult(),
      new NextPress(),
      new SavePress(),
      new ManualClick(),
      new ListClicks(),
      new ClickDetail(),
      new SaveShot(),
      new ListShots(),
      new ShotDetail(),
      new ScreenRead(screen, cast),
      new ScreenStreamRead(screen, cast),
      // Moda가 직접 보는 지금 화면 (2026-12-07): 앞 탭의 글자
      new ScreenText(screen),
      new ScreenControl(cast, live),
      // 사람이 콘솔 화면에서 파일 올리기 (2026-12-10)
      new ScreenFilesPut(cast),
      new JobLive(live),
      new LiveScreens(live),
      new LiveScreensStream(live),
      new OwnTab(live),
      new ListIntegrations(),
      new IntegrationDetail(),
      new BuildIntegration(),
      new RebuildIntegration(),
      new EnableIntegration(),
      new TurnOffIntegration(),
      new DeleteIntegration(),
      new SaveBuild(),
      new SaveRequests(autoApiTools),
      new SiteTools(),
      new SiteRun(),
      new SiteResult(),
      new NextRun(),
      new SaveRun(autoRepair),
      new ListSuggestions(),
      new DismissSuggestion(),
      new ReviewMaterial(),
      new SaveReview(),
      new ManualRun(),
    ])
      moida.addOperation(operation);
    moida.onEvent('task.approval.granted', new ApprovalDecided('granted'));
    moida.onEvent('task.approval.revision_requested', new ApprovalDecided('revised'));
    moida.onEvent('task.approval.rejected', new ApprovalDecided('closed'));
    moida.onEvent('task.approval.cancelled', new ApprovalDecided('closed'));
    moida.onEvent('task.task.changed', new TaskSettled());
  }
}
