import type {
  ClickDetailView,
  ShotImageView,
  ShotListView,
} from '../../../../plugins/browser-tabs/server/click-views';
import type { IntegrationListView } from '../../../../plugins/browser-tabs/server/integration-views';
import type { LiveListView } from '../../../../plugins/browser-tabs/server/live-views';
import type { LoginCardView } from '../../../../plugins/browser-tabs/server/login-views';
import type { ReadShotView, SiteListView } from '../../../../plugins/browser-tabs/server/views';
import type { RepoAskView } from '../../../../plugins/code-github/server/repo-ask-views';
import type {
  PullDiffView,
  PullView,
  RemoteRepoListView,
  RepoListView,
  TaskAskView,
} from '../../../../plugins/code-github/server/views';
import type {
  AgentLeadView,
  AgentListView,
  AgentView,
} from '../../../server/src/modules/task/agent/agent.view';
import type {
  AiTestView,
  AiToolListView,
  EngineListView,
} from '../../../server/src/modules/task/ai/ai-login.view';
import type {
  ApiCallLineView,
  ApiCallListView,
  ApiConnectorListView,
} from '../../../server/src/modules/task/api-connector/api-connector.view';
import type {
  ApprovalPageView,
  ApprovalView,
} from '../../../server/src/modules/task/approval/approval.view';
import type { ChatDetailView, ChatListView } from '../../../server/src/modules/task/chat/chat.view';
import type { ChatTrashView } from '../../../server/src/modules/task/chat/chat-trash.view';
import type { ChatLiveView } from '../../../server/src/modules/task/chat/run-live.view';
import type { ConfigTrialListView } from '../../../server/src/modules/task/config-trial/config-trial.view';
import type {
  ConnectorPresetListView,
  ExternalToolListView,
  OAuthStartView,
} from '../../../server/src/modules/task/external-tool/external-tool.view';
import type { GoldenListView } from '../../../server/src/modules/task/golden/golden.view';
import type {
  HookPanelView,
  MoidaHooksView,
} from '../../../server/src/modules/task/hook/hook.view';
import type {
  OutputPageView,
  OutputSavedView,
} from '../../../server/src/modules/task/output/output.view';
import type {
  OutputShareListView,
  OutputShareView,
} from '../../../server/src/modules/task/output-share/output-share.view';
import type { ProfileListView } from '../../../server/src/modules/task/profile/profile-note.view';
import type {
  ProjectListView,
  ProjectView,
} from '../../../server/src/modules/task/project/project.view';
import type { ProjectActivityView } from '../../../server/src/modules/task/project/project-activity.view';
import type { ProjectAutomationsView } from '../../../server/src/modules/task/project/project-board.view';
import type {
  ProjectRunDetailView,
  ProjectRunListView,
} from '../../../server/src/modules/task/project-run/project-run.view';
import type {
  ProjectToolDetailView,
  ProjectToolListView,
} from '../../../server/src/modules/task/project-tool/project-tool.view';
import type {
  RunnerListView,
  RunnerView,
} from '../../../server/src/modules/task/runner/runner.view';
import type {
  ScheduleListView,
  ScheduleView,
} from '../../../server/src/modules/task/schedule/schedule.view';
import type {
  ServiceKeyListView,
  ServiceKeyMadeView,
  ServiceKeySecretsView,
  ServiceKeyView,
} from '../../../server/src/modules/task/service/service-key.view';
import type { ServiceRunListView } from '../../../server/src/modules/task/service/service-run.view';
import type {
  SkillDetailView,
  SkillListView,
  SkillSavedView,
} from '../../../server/src/modules/task/skill/skill.view';
import type {
  SkillDraftDecidedView,
  SkillDraftListView,
} from '../../../server/src/modules/task/skill-draft/skill-draft.view';
import type { SkillLessonListView } from '../../../server/src/modules/task/skill-lesson/skill-lesson.view';
import type {
  TaskDetailView,
  TaskPageView,
  TaskTrashedView,
  TaskView,
} from '../../../server/src/modules/task/task/task.view';
import type {
  AiPriceListView,
  ChatCostView,
  UsageView,
} from '../../../server/src/modules/task/usage/usage.view';
import type { LinkPreviewView } from '../../../server/src/modules/task/web/link-preview.view';
import type {
  WebFindListView,
  WebFindView,
} from '../../../server/src/modules/task/web-find/web-find.view';
import type {
  WorkItemListView,
  WorkItemSpecListView,
} from '../../../server/src/modules/task/work-item/work-item.view';

// 서버가 돌려주는 모양. import 없는 view 파일의 toJSON()이 원본이다 (API설계 2장).
// 서버 코드가 웹 번들에 들어가지 않게 반드시 import type으로만 가져온다.

/** 링크 미리보기 카드 (F3, 2026-11-21) */
export type LinkPreview = ReturnType<LinkPreviewView['toJSON']>;
export type Task = ReturnType<TaskView['toJSON']>;
export type TaskPage = ReturnType<TaskPageView['toJSON']>;
export type TaskTrashed = ReturnType<TaskTrashedView['toJSON']>;
export type TaskDetail = ReturnType<TaskDetailView['toJSON']>;
export type TaskEvent = TaskDetail['events'][number];
export type TaskRun = TaskDetail['runs'][number];
export type TaskOutput = TaskDetail['outputs'][number];
export type OutputPage = ReturnType<OutputPageView['toJSON']>;
export type Output = OutputPage['outputs'][number];
export type OutputUsage = OutputPage['usage'];
export type OutputSaved = ReturnType<OutputSavedView['toJSON']>;
export type OutputShare = ReturnType<OutputShareView['toJSON']>;
export type OutputShareList = ReturnType<OutputShareListView['toJSON']>;
export type ProfileList = ReturnType<ProfileListView['toJSON']>;
export type ProfileNote = ProfileList['notes'][number];
/** 프로젝트 (docs/운영.md 13.2): 저장소 프로젝트 · 앱 프로젝트 */
export type ProjectList = ReturnType<ProjectListView['toJSON']>;
export type Project = ReturnType<ProjectView['toJSON']>;
/** 끝까지 모드 (2026-12-11): 목록 · 하나와 회차마다 따진 결과 */
export type ProjectRunList = ReturnType<ProjectRunListView['toJSON']>;
export type ProjectRun = ProjectRunList['items'][number];
export type ProjectRunDetail = ReturnType<ProjectRunDetailView['toJSON']>;
/** 프로젝트의 자동화 · 개요 (C, docs/작업장.md 17.4) */
export type ProjectAutomationList = ReturnType<ProjectAutomationsView['toJSON']>;
export type ProjectActivity = ReturnType<ProjectActivityView['toJSON']>;
export type RoomActivity = ProjectActivity['rooms'][number];
/** 바깥 연결 (docs/바깥연결.md, 2026-12-07): 프로젝트의 키 · 큐 · 최근 요청 */
export type ServiceKeyList = ReturnType<ServiceKeyListView['toJSON']>;
export type ServiceKeyLine = ServiceKeyList['items'][number];
export type ServiceKey = ReturnType<ServiceKeyView['toJSON']>;
export type ServiceKeyMade = ReturnType<ServiceKeyMadeView['toJSON']>;
export type ServiceKeySecrets = ReturnType<ServiceKeySecretsView['toJSON']>;
export type ServiceRunList = ReturnType<ServiceRunListView['toJSON']>;
export type ServiceRun = ServiceRunList['items'][number];
/** 일감 (docs/운영.md 13.3 P3): 프로젝트 안의 기능 · 버그 · 디자인 일과 그 단계 */
export type WorkItemList = ReturnType<WorkItemListView['toJSON']>;
export type WorkItem = WorkItemList['items'][number];
/** 일감의 설계서 판들 (docs/운영.md D29 · P8): Moda 에이전트가 쓰는 핵심 설계, 최근 판부터 */
export type WorkItemSpecList = ReturnType<WorkItemSpecListView['toJSON']>;
export type WorkItemSpec = WorkItemSpecList['specs'][number];
/** 에이전트 훅 (docs/운영.md D28 · 13.5 P5): 프로젝트 화면의 훅 칸 · Moida 전체 훅 */
export type HookPanel = ReturnType<HookPanelView['toJSON']>;
export type ProjectToolList = ReturnType<ProjectToolListView['toJSON']>;
export type ProjectToolDetail = ReturnType<ProjectToolDetailView['toJSON']>;
export type MoidaHooks = ReturnType<MoidaHooksView['toJSON']>;
export type HookPoints = MoidaHooks['hooks'];
/** code-github 패키지의 저장소 목록 (저장소 프로젝트를 만들 때 고른다) */
export type CodeRepoList = ReturnType<RepoListView['toJSON']>;
export type CodeRepo = CodeRepoList['repos'][number];
/** 토큰으로 보이는 GitHub 저장소 (새 프로젝트에서 고른다, K3a) */
export type RemoteRepoList = ReturnType<RemoteRepoListView['toJSON']>;
export type RemoteRepo = RemoteRepoList['repos'][number];
/** 서버 브라우저의 사이트 (browser-tabs, 브라우저 작업의 사이트 고르기 C) */
export type BrowserSiteList = ReturnType<SiteListView['toJSON']>;
export type GoldenList = ReturnType<GoldenListView['toJSON']>;
export type Golden = GoldenList['goldens'][number];
/** 설정 견주기 (P7): 엔진 · 모델 · 커넥터 · 지시문 틀 하나를 골든 과제로 견준다 */
export type TrialList = ReturnType<ConfigTrialListView['toJSON']>;
export type Trial = TrialList['trials'][number];
export type LessonList = ReturnType<SkillLessonListView['toJSON']>;
export type Lesson = LessonList['lessons'][number];
export type SkillList = ReturnType<SkillListView['toJSON']>;
export type SkillDetail = ReturnType<SkillDetailView['toJSON']>;
export type SkillSaved = ReturnType<SkillSavedView['toJSON']>;
/** 역할마다 스킬을 키운다 (2026-11-28): 역할의 스킬과 버전마다 점수 · 에이전트가 제안한 스킬 */
export type SkillDraftList = ReturnType<SkillDraftListView['toJSON']>;
export type SkillDraft = SkillDraftList['drafts'][number];
export type SkillDraftDecided = ReturnType<SkillDraftDecidedView['toJSON']>;
export type Runner = ReturnType<RunnerView['toJSON']>;
export type RunnerList = ReturnType<RunnerListView['toJSON']>;
export type Approval = ReturnType<ApprovalView['toJSON']>;
/** 설정 바꾸기의 바뀔 칸 한 줄 (2026-11-15 C) */
export type SettingChangeLine = NonNullable<Approval['changes']>[number];
export type ApprovalPage = ReturnType<ApprovalPageView['toJSON']>;
export type Agent = ReturnType<AgentView['toJSON']>;
export type AgentList = ReturnType<AgentListView['toJSON']>;
/** 공간의 대표 (O-2, 숨은 에이전트). 첫 대화 전이면 lead가 null */
export type AgentLead = ReturnType<AgentLeadView['toJSON']>;
/** 외부 도구 (2차 7단계). 토큰은 실리지 않는다 (hasSecret만) */
export type ExternalToolList = ReturnType<ExternalToolListView['toJSON']>;
export type ExternalTool = ExternalToolList['tools'][number];
/** 추천 커넥터 (C2): 저장소의 공식 원격 MCP 목록과 이미 더했는지 */
export type ConnectorPresetList = ReturnType<ConnectorPresetListView['toJSON']>;
/** OAuth 커넥터의 로그인 시작 (C1): 같은 탭으로 열 로그인 서버의 주소 */
/** API 커넥터 (2026-11-24): 에이전트가 낸 정의서로 붙인 REST API. 키는 넣었는지만 */
export type ApiConnectorList = ReturnType<ApiConnectorListView['toJSON']>;
export type ApiConnector = ApiConnectorList['connectors'][number];
export type ApiCallList = ReturnType<ApiCallListView['toJSON']>;
export type ApiCallLine = ReturnType<ApiCallLineView['toJSON']>;
export type ExternalToolOAuthStart = ReturnType<OAuthStartView['toJSON']>;
export type Schedule = ReturnType<ScheduleView['toJSON']>;
export type ScheduleList = ReturnType<ScheduleListView['toJSON']>;
export type Usage = ReturnType<UsageView['toJSON']>;
export type UsageAgent = Usage['agents'][number];
export type UsageWindow = Usage['plan'][number];
/** 이번 달 비용 (2026-12-01): 합계 · 엔진과 방식별 · 에이전트별 */
export type UsageCost = NonNullable<Usage['cost']>;
/** 가격표 (설정 › AI, 2026-12-01): 토큰 100만 개의 USD */
export type AiPrices = ReturnType<AiPriceListView['toJSON']>;
/** 대화 하나의 비용 (GET /api/usage/chats/:id) */
export type ChatCost = ReturnType<ChatCostView['toJSON']>;
/** AI 도구마다의 로그인 상태 (AI 메뉴, 러너 메뉴) */
export type AiTools = ReturnType<AiToolListView['toJSON']>;
export type AiTool = AiTools['tools'][number];
/** 엔진 목록 (task/engines.json, 리팩토링 E1): 도구 이름 · 생각 강도 · 모델 · 로그인 흐름 */
export type EngineList = ReturnType<EngineListView['toJSON']>;
export type Engine = EngineList['engines'][number];
/** 맡긴 연결 확인 · 웹 로그인의 작업 */
export type AiTest = ReturnType<AiTestView['toJSON']>;
/** code-github 패키지의 PR (승인 화면의 code.pr.merge 대상). 패키지의 view가 원본이다 */
export type CodePull = ReturnType<PullView['toJSON']>;
/** code-github 패키지의 PR 바뀐 코드 (대화의 코드 작업 카드 · 머지 승인, 2026-12-07) */
export type CodePullDiff = ReturnType<PullDiffView['toJSON']>;
/** code-github 패키지의 코드 작업 요청 (승인 화면의 code.task.start 대상, 2026-11-15 C) */
export type CodeAsk = ReturnType<TaskAskView['toJSON']>;
/** code-github의 저장소 요청 (승인 화면의 code.repo.* 대상, 2026-12-07 GitHub 연결을 대화로) */
export type CodeRepoAsk = ReturnType<RepoAskView['toJSON']>;
/** browser-tabs 패키지의 사이트 도구 목록 (외부 도구 화면의 "만든 도구", 2026-11-27) */
export type SiteToolList = ReturnType<IntegrationListView['toJSON']>;
export type SiteTool = SiteToolList['integrations'][number];
/** browser-tabs 패키지의 승인된 클릭 하나 (승인 화면이 그린다) */
export type BrowserClick = ReturnType<ClickDetailView['toJSON']>;
/** browser-tabs 패키지의 작업 화면 목록 · 하나 */
export type BrowserShots = ReturnType<ShotListView['toJSON']>;
/** 도는 사이트 일의 탭 · 기다림, 사람이 쓰는 중인 사이트 (대화 옆 칸, 2026-11-30) */
export type BrowserLive = ReturnType<LiveListView['toJSON']>;
export type BrowserShot = ReturnType<ShotImageView['toJSON']>;
/** browser-tabs 패키지의 로그인 카드: 칸(종류만) · 값이 갈 곳 · 러너의 진행 상태 (2026-11-19) */
export type BrowserLoginCard = ReturnType<LoginCardView['toJSON']>;
export type ChatList = ReturnType<ChatListView['toJSON']>;
export type ChatSummary = ChatList['chats'][number];
/** 휴지통의 대화들 (2026-11-19 휴지통 A) */
export type ChatTrash = ReturnType<ChatTrashView['toJSON']>;
export type TrashedChat = ChatTrash['chats'][number];
export type ChatDetail = ReturnType<ChatDetailView['toJSON']>;
/** 대화 하나의 머리 (만들기 · 보내기의 응답도 이 모양) */
export type Chat = ChatDetail['chat'];
export type ChatTurn = ChatDetail['turns'][number];
/** 회차에 넣은 참조 하나 (2026-11-15 B) */
export type ChatRef = ChatTurn['refs'][number];
/** 에이전트가 동시에 일하는 칸의 한 줄 */
export type ChatTeamMember = ChatDetail['team'][number];
/** 기다리는 결과 카드 (2차 2단계) */
export type ChatCard = NonNullable<ChatDetail['card']>;
/** 대화의 소식 한 줄 (과정 · 맡기 전의 질문 · 답 · 맡음) */
export type ChatNews = ChatDetail['news'][number];
/** 대화의 실시간 보기 (GET api/chats/:id/live, 2026-12-10): 도는 일마다 쓰는 중인 답 · 생각 · 하는 일 */
export type ChatLive = ReturnType<ChatLiveView['toJSON']>;
export type LiveTask = ChatLive['tasks'][number];
/** 대화가 쓴 토큰 (O-1): 대화 전체 · 에이전트별, 회차마다 */
export type ChatUsage = ChatDetail['usage'];
export type ChatTurnUsage = ChatUsage['turns'][number];

/** 찾기 (2026-12-12): 서버 브라우저로 읽어 조건에 맞는 것만 카드로. 결과는 에이전트가 나눠 보낸다 */
export type WebFind = ReturnType<WebFindView['toJSON']>;
export type WebFindResult = NonNullable<WebFind['result']>;
export type WebFindCard = WebFindResult['cards'][number];
export type WebFindList = ReturnType<WebFindListView['toJSON']>;
/** 에이전트가 읽은 화면의 그림 (browser-tabs, 7일) */
export type ReadShot = ReturnType<ReadShotView['toJSON']>;
