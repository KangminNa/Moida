'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type { HubList, HubScriptDetail, HubScriptList } from './types';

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
