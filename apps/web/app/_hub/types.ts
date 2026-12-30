import type { CheckView } from '../../../server/src/modules/hub/check/check.view';
import type { CheckCommandView } from '../../../server/src/modules/hub/check-command/check-command.view';
import type {
  CodeChangesView,
  CodeFileView,
  CodePairView,
  CodeShipView,
  CodeTreeView,
} from '../../../server/src/modules/hub/code/code.view';
import type {
  CommandBookView,
  CommandQueueView,
  CommandRevisionsView,
} from '../../../server/src/modules/hub/command/command.view';
import type { HubListView, HubView } from '../../../server/src/modules/hub/computer/hub.view';
import type { HubDirectView } from '../../../server/src/modules/hub/direct/hub-direct.view';
import type { SiteFlowListView } from '../../../server/src/modules/hub/flow/site-flow.view';
import type { HubGithubView } from '../../../server/src/modules/hub/github/hub-github.view';
import type {
  AppFeatureListView,
  AppFeatureRevisionsView,
} from '../../../server/src/modules/hub/note/app-feature.view';
import type {
  AppNoteListView,
  AppNoteRevisionsView,
} from '../../../server/src/modules/hub/note/app-note.view';
import type { PageShotListView } from '../../../server/src/modules/hub/page-shot/page-shot.view';
import type {
  AppOutcomeListView,
  ScriptDetailView,
  ScriptListView,
} from '../../../server/src/modules/hub/script/script.view';
import type { HubSessionsView } from '../../../server/src/modules/hub/sessions/hub-sessions.view';
import type { ShareRequestListView } from '../../../server/src/modules/hub/share/share-request.view';
import type { ReplyWatchListView } from '../../../server/src/modules/hub/watch/reply-watch.view';
import type {
  RepoView,
  WorkspaceListView,
} from '../../../server/src/modules/hub/workspace/workspace.view';
import type { ChatFolderListView } from '../../../server/src/modules/task/chat/chat-folder.view';

// 허브(hub)의 응답 모양 (H1, 2026-12-17): 서버 view에서 그대로 가져온다

export type Hub = ReturnType<HubView['toJSON']>;
export type HubList = ReturnType<HubListView['toJSON']>;
/** 허락받지 않은 다른 사람의 컴퓨터: 이름 · 주인 · 내가 보낸 요청만 */
export type HubOther = HubList['others'][number];
export type HubGrant = Hub['grants'][number];
/** 다른 사람에게 준 허락 · 답을 기다리는 요청 (O5b) */
export type HubShare = Hub['shares'][number];
export type HubAsk = Hub['asks'][number];
export type ShareAskList = ReturnType<ShareRequestListView['toJSON']>;
export type ShareAskCard = ShareAskList['requests'][number];
export type HubScriptList = ReturnType<ScriptListView['toJSON']>;
export type HubScript = HubScriptList['scripts'][number];
export type HubScriptDetail = ReturnType<ScriptDetailView['toJSON']>;
export type HubStep = HubScriptDetail['steps'][number];
export type HubCommandBook = ReturnType<CommandBookView['toJSON']>;
export type HubCommand = HubCommandBook['commands'][number];
export type HubCommandRevisions = ReturnType<CommandRevisionsView['toJSON']>;
export type HubCommandQueue = ReturnType<CommandQueueView['toJSON']>;
/** 기능 카드 (V5c) */
export type AppFeatureList = ReturnType<AppFeatureListView['toJSON']>;
export type AppFeature = AppFeatureList['features'][number];
export type AppFeatureRevisions = ReturnType<AppFeatureRevisionsView['toJSON']>;
/** 앱 · 사이트마다 화면 일의 성공과 못 끝낸 까닭 (D1c-1) */
export type AppOutcomeList = ReturnType<AppOutcomeListView['toJSON']>;
export type AppOutcome = AppOutcomeList['outcomes'][number];
export type AppNoteList = ReturnType<AppNoteListView['toJSON']>;
export type AppNote = AppNoteList['notes'][number];
export type AppNoteRevisions = ReturnType<AppNoteRevisionsView['toJSON']>;
export type HubSessions = ReturnType<HubSessionsView['toJSON']>;
/** 그 컴퓨터로 저장소 받기의 지금 (docs/허브.md 5d-8) */
export type HubGithub = ReturnType<HubGithubView['toJSON']>;
export type HubGithubState = NonNullable<HubGithub['state']>;
export type DirectSessionList = ReturnType<HubDirectView['toJSON']>;
export type DirectSession = DirectSessionList['sessions'][number];
/** 같은 파일을 고치는 다른 세션 (허브.md 5p-6) */
export type DirectOverlap = DirectSession['overlaps'][number];
export type HubFolderList = ReturnType<ChatFolderListView['toJSON']>;
export type ChatFolder = HubFolderList['folders'][number];
export type HubRepo = ReturnType<RepoView['toJSON']>;
export type HubCopyList = ReturnType<WorkspaceListView['toJSON']>;
export type HubCopy = HubCopyList['workspaces'][number];
/** 폴더의 준비 · 테스트 명령과 사본 하나의 마지막 테스트 (O4c) */
export type CheckCommand = ReturnType<CheckCommandView['toJSON']>;
export type CopyCheck = ReturnType<CheckView['toJSON']>;
export type CheckRun = NonNullable<CopyCheck['last']>;
export type CodeChanges = ReturnType<CodeChangesView['toJSON']>;
export type CodeChange = CodeChanges['files'][number];
export type CodePair = ReturnType<CodePairView['toJSON']>;
/** 커밋 · 올리기 칸의 지금 (O3b) */
export type CodeShip = ReturnType<CodeShipView['toJSON']>;
export type CodeTree = ReturnType<CodeTreeView['toJSON']>;
export type CodeFile = ReturnType<CodeFileView['toJSON']>;
/** 답장 지켜보기 (V5b) */
/** 코드 작업의 전후 사진 (5d-3장) */
export type PageShotList = ReturnType<PageShotListView['toJSON']>;
export type PageShot = PageShotList['shots'][number];
export type ReplyWatchList = ReturnType<ReplyWatchListView['toJSON']>;
export type ReplyWatch = ReplyWatchList['watches'][number];
/** 새것이 오면 도는 자동화의 확인 (8p장) */
export type SiteFlowList = ReturnType<SiteFlowListView['toJSON']>;
export type SiteFlow = SiteFlowList['flows'][number];
