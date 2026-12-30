'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type {
  AppFeatureList,
  AppFeatureRevisions,
  AppNoteList,
  AppNoteRevisions,
  AppOutcomeList,
  CheckCommand,
  CodeChanges,
  CodeFile,
  CodePair,
  CodeShip,
  CodeTree,
  CopyCheck,
  DirectSessionList,
  HubCommandBook,
  HubCommandQueue,
  HubCommandRevisions,
  HubCopy,
  HubCopyList,
  HubFolderList,
  HubGithub,
  HubList,
  HubRepo,
  HubScriptDetail,
  HubScriptList,
  HubSessions,
  PageShotList,
  ReplyWatchList,
  ShareAskList,
  SiteFlowList,
} from './types';

// 여러 화면이 함께 쓰는 읽기 (hub, H1d 2026-12-17).

/** 변경 신호의 주제 (서버 Hub.SIGNAL, id = 허브 id): 연결 · 멈춤 · 권한 · 스크립트 사건 */
const HUB_TOPICS = ['hub'];

/** 허브 목록과 지금 하는 일 */
export function useHubs() {
  return useLiveValue('hubs', () => api<HubList>('GET', '/api/hubs'), HUB_TOPICS);
}

/** 연결 · 끊김(hub)과 상태 바뀜(hub.direct) */
const DIRECT_TOPICS = ['hub', 'hub.direct'];

/** 사람이 직접 연 Claude Code · Codex 세션 (docs/허브.md 5p-4) */
export function useDirectSessions() {
  return useLiveValue(
    'direct-sessions',
    () => api<DirectSessionList>('GET', '/api/direct-sessions'),
    DIRECT_TOPICS,
  );
}

/** 연결 · 끊김(hub)과 받는 동안의 모습(hub.github) */
const GITHUB_TOPICS = ['hub', 'hub.github'];

/** 그 컴퓨터로 저장소 받기의 지금 (docs/허브.md 5d-8) */
export function useHubGithub(hubId: string) {
  return useLiveValue(
    `hub-github:${hubId}`,
    () => api<HubGithub>('GET', `/api/hubs/${hubId}/repos`),
    GITHUB_TOPICS,
    hubId,
  );
}

/** 이 대화에서 Moda가 알린 허락 요청 (O5b) */
export function useChatShareAsks(chatId: string) {
  return useLiveValue(
    `chat-share-asks:${chatId}`,
    () => api<ShareAskList>('GET', `/api/share-requests?chat=${chatId}`),
    HUB_TOPICS,
  );
}

/** 이 세션이 지켜보는 대화들 (V5b) */
export function useReplyWatches(chatId: string) {
  return useLiveValue(
    `reply-watches:${chatId}`,
    () => api<ReplyWatchList>('GET', `/api/reply-watches?chat=${chatId}`),
    HUB_TOPICS,
  );
}

/** 변경 신호의 주제 (서버 PageShot.SIGNAL) */
const SHOT_TOPICS = ['hub.shot'];

/** 이 대화의 코드 작업이 찍은 화면 사진, 찍은 차례로 */
export function usePageShots(chatId: string) {
  return useLiveValue(
    `page-shots:${chatId}`,
    () => api<PageShotList>('GET', `/api/page-shots?chat=${chatId}`),
    SHOT_TOPICS,
  );
}

/** 앱들이 새것을 확인하는 사이트 (스케줄 화면, 8p장) */
export function useSiteFlows() {
  return useLiveValue('site-flows', () => api<SiteFlowList>('GET', '/api/site-flows'), HUB_TOPICS);
}

/** 허브 하나의 최근 스크립트 (그 허브의 신호만) */
export function useHubScripts(hubId: string) {
  return useLiveValue(
    `hub-scripts:${hubId}`,
    () => api<HubScriptList>('GET', `/api/hubs/${hubId}/scripts`),
    HUB_TOPICS,
    hubId,
  );
}

/** 스크립트 하나의 단계 (그 허브의 신호만) */
export function useHubScript(hubId: string, scriptId: string) {
  return useLiveValue(
    `hub-script:${scriptId}`,
    () => api<HubScriptDetail>('GET', `/api/hub-scripts/${scriptId}`),
    HUB_TOPICS,
    hubId,
  );
}

/** 변경 신호의 주제 (서버 AppNoteRepository.SIGNAL): 사용법 · 버전 · 셈이 바뀔 때 */
const NOTE_TOPICS = ['hub.note'];

/** 앱별 사용법 (관리자는 끈 것까지) */
export function useAppNotes() {
  return useLiveValue('app-notes', () => api<AppNoteList>('GET', '/api/app-notes'), NOTE_TOPICS);
}

/** 앱 · 사이트마다 화면 일의 성공 (D1c-1). 스크립트가 끝날 때 바뀐다 */
export function useAppOutcomes() {
  return useLiveValue(
    'app-outcomes',
    () => api<AppOutcomeList>('GET', '/api/app-notes/outcomes'),
    HUB_TOPICS,
  );
}

/** 앱 · 사이트의 기능 카드 (V5c, 관리자는 끈 것까지) */
export function useAppFeatures() {
  return useLiveValue(
    'app-features',
    () => api<AppFeatureList>('GET', '/api/app-features'),
    NOTE_TOPICS,
  );
}

/** 기능 하나의 버전들 */
export function useAppFeatureRevisions(id: string) {
  return useLiveValue(
    `app-feature:${id}`,
    () => api<AppFeatureRevisions>('GET', `/api/app-features/${id}/revisions`),
    NOTE_TOPICS,
  );
}

/** 사용법 하나의 버전들 */
export function useAppNoteRevisions(id: string) {
  return useLiveValue(
    `app-note:${id}`,
    () => api<AppNoteRevisions>('GET', `/api/app-notes/${id}/revisions`),
    NOTE_TOPICS,
  );
}

/** 변경 신호의 주제 (서버 CommandRepository.SIGNAL): 명령 · 판 · 셈이 바뀔 때 */
const COMMAND_TOPICS = ['hub.command'];

/** 명령 책 (관리자는 끈 것까지) */
export function useHubCommands() {
  return useLiveValue(
    'hub-commands',
    () => api<HubCommandBook>('GET', '/api/hub-commands'),
    COMMAND_TOPICS,
  );
}

/** 명령 하나의 버전들 */
export function useHubCommandRevisions(name: string) {
  return useLiveValue(
    `hub-command:${name}`,
    () =>
      api<HubCommandRevisions>('GET', `/api/hub-commands/${encodeURIComponent(name)}/revisions`),
    COMMAND_TOPICS,
  );
}

/** 정리 큐 (스크립트가 끝날 때마다 쌓인다) */
export function useHubCommandQueue() {
  return useLiveValue(
    'hub-command-queue',
    () => api<HubCommandQueue>('GET', '/api/hub-commands/queue'),
    COMMAND_TOPICS,
  );
}

/** 그 컴퓨터 앱의 세션 탭 (L1): 앱이 알린 마지막 상태. 바뀌면 앱이 다시 알리므로 짧게 다시 읽는다 */
export function useHubSessions(hubId: string) {
  return useLiveValue(
    `hub-sessions:${hubId}`,
    () => api<HubSessions>('GET', `/api/hubs/${hubId}/sessions`),
    HUB_TOPICS,
    hubId,
  );
}

/** 그 컴퓨터에서 고를 수 있는 작업 폴더 (L1): 최근 쓴 폴더 + 받은 파일 권한. repo를 주면 그 저장소의 폴더인지도 (O5c) */
export function useHubFolders(hubId: string | null, repo: string | null = null) {
  const ask = repo ? `?repo=${encodeURIComponent(repo)}` : '';
  return useLiveValue<HubFolderList | null>(
    `hub-folders:${hubId ?? ''}:${repo ?? ''}`,
    async () =>
      hubId
        ? api<HubFolderList>('GET', `/api/hubs/${hubId}/folders${ask}`)
        : { ok: true, data: null },
    // 저장소를 물으면 앱이 폴더마다 git을 본다: 신호마다 다시 묻지 않는다
    repo ? null : HUB_TOPICS,
    hubId ?? undefined,
  );
}

/** 고른 폴더가 사본을 만들 수 있는 저장소인가 (O2). 그 컴퓨터의 앱이 그때 git으로 본다: 신호로 다시 읽지 않는다 */
export function useHubRepo(hubId: string | null, path: string | null) {
  return useLiveValue<HubRepo | null>(
    `hub-repo:${hubId ?? ''}:${path ?? ''}`,
    async () =>
      hubId && path
        ? api<HubRepo>('GET', `/api/hubs/${hubId}/repo?path=${encodeURIComponent(path)}`)
        : { ok: true, data: null },
    null,
  );
}

/** 변경 신호의 주제 (서버 WorkspaceRepository.SIGNAL, id = 허브 id): 사본을 만들고 지울 때 */
const COPY_TOPICS = ['hub.workspace'];

/** 사본 하나 (바뀐 파일 수 · 새 커밋 수는 그때 센다). when이 바뀌면 다시 센다: 회차가 끝날 때 · 컴퓨터가 켜질 때 */
export function useHubCopy(id: string, hubId: string, when = '') {
  return useLiveValue(
    `hub-copy:${id}:${when}`,
    () => api<HubCopy>('GET', `/api/workspaces/${id}`),
    COPY_TOPICS,
    hubId,
  );
}

/** 그 컴퓨터에 남은 사본들 */
export function useHubCopies(hubId: string) {
  return useLiveValue(
    `hub-copies:${hubId}`,
    () => api<HubCopyList>('GET', `/api/hubs/${hubId}/workspaces`),
    COPY_TOPICS,
    hubId,
  );
}

/** 변경 신호의 주제 (서버 CheckRepository, id = 허브 id): 테스트 명령 · 후보의 테스트 (O4c) */
const CHECK_TOPICS = ['hub.check'];

/** 그 폴더의 준비 · 테스트 명령 */
export function useCheckCommand(hubId: string, dir: string) {
  const url = `/api/hubs/${hubId}/check-command?dir=${encodeURIComponent(dir)}`;
  return useLiveValue(url, () => api<CheckCommand>('GET', url), CHECK_TOPICS, hubId);
}

/** 사본 하나의 마지막 테스트 */
export function useCopyCheck(id: string, hubId: string) {
  return useLiveValue(
    `copy-check:${id}`,
    () => api<CopyCheck>('GET', `/api/workspaces/${id}/check`),
    CHECK_TOPICS,
    hubId,
  );
}

/** 코드 화면의 주소 (O3): 값이 없는 칸은 싣지 않는다 */
function codeUrl(hubId: string, what: string, ask: Record<string, string | null>): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(ask)) if (value) params.set(name, value);
  return `/api/hubs/${hubId}/${what}?${params}`;
}

// 아래 넷은 그 컴퓨터의 앱이 그때 읽는다 (O3, docs/허브.md 5o): 신호가 없어 화면이 reload로 다시 읽는다 (_code/use-fresh)

/** 그 폴더에서 바뀐 파일들. since가 있으면 그 커밋 뒤로 전부, 없으면 커밋 안 한 것 */
export function useCodeChanges(hubId: string, dir: string, since: string | null) {
  const url = codeUrl(hubId, 'changes', { dir, since });
  return useLiveValue(url, () => api<CodeChanges>('GET', url), null);
}

/** 브랜치를 어디까지 올렸는가 (O3b) */
export function useCodeShip(hubId: string, dir: string) {
  const url = codeUrl(hubId, 'ship', { dir });
  return useLiveValue(url, () => api<CodeShip>('GET', url), null);
}

/** 폴더 한 층(path)이나 이름으로 찾은 파일(find) */
export function useCodeTree(hubId: string, dir: string, path: string, find = '') {
  const url = codeUrl(hubId, 'tree', { dir, path, find });
  return useLiveValue(url, () => api<CodeTree>('GET', url), null);
}

/** 파일 하나. compare면 바뀌기 전(before)도 함께 */
export function useCodeFile(
  hubId: string,
  dir: string,
  path: string,
  compare: { since: string | null } | null,
) {
  const url = compare
    ? codeUrl(hubId, 'changes/file', { dir, path, since: compare.since })
    : codeUrl(hubId, 'file', { dir, path });
  return useLiveValue<Pick<CodePair, 'after'> & { before: CodePair['before'] | null }>(
    url,
    async () => {
      if (compare) return api<CodePair>('GET', url);
      const reply = await api<CodeFile>('GET', url);
      return reply.ok ? { ok: true, data: { before: null, after: reply.data } } : reply;
    },
    null,
  );
}
