'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type {
  HubCommandBook,
  HubCommandQueue,
  HubCommandRevisions,
  HubList,
  HubScriptDetail,
  HubScriptList,
} from './types';

// 여러 화면이 함께 쓰는 읽기 (hub, H1d 2026-12-17).

/** 변경 신호의 주제 (서버 Hub.SIGNAL, id = 허브 id): 연결 · 멈춤 · 권한 · 스크립트 사건 */
const HUB_TOPICS = ['hub'];

/** 허브 목록과 지금 하는 일 */
export function useHubs() {
  return useLiveValue('hubs', () => api<HubList>('GET', '/api/hubs'), HUB_TOPICS);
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
