'use client';

import { type ApiReply, api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type {
  Brief,
  CardTemplates,
  GrantList,
  HandoffList,
  Item,
  ItemBoard,
  PenpotFileList,
  PublishList,
  PublishPlaces,
  RoomDetail,
  RoomKeyList,
  RoomList,
  RoomRequestList,
  RoomTemplates,
  Talk,
  TemplateDetail,
  TemplateList,
} from './types';

// 작업장의 읽기 (docs/작업장.md 12.4 · 12.5). 변경 신호(/api/stream)는 관리자에게만 열린다:
// 판 · 결과물은 회원 화면(/w)도 같은 길로 읽고, 그때는 live=false (신호 없이 처음과 쓴 뒤에만 읽는다)

/** 작업 · 참여 · 결과물 · 댓글이 바뀜 */
const ROOM_TOPICS = ['workshop.*'];

export function useRooms() {
  return useLiveValue('rooms', () => api<RoomList>('GET', '/api/rooms'), ROOM_TOPICS);
}

/** 작업 이름 하나 (새 대화의 "작업에서 일해요"). id가 없으면 읽지 않는다 */
export function useRoomName(id: string | null): string | null {
  const detail = useLiveValue(
    `room-name:${id ?? ''}`,
    () => (id ? api<RoomDetail>('GET', `/api/rooms/${id}`) : Promise.resolve(NO_ROOM)),
    [],
  );
  return detail.data?.room.name ?? null;
}
/** 작업이 없을 때 읽지 않고 돌려주는 답 */
const NO_ROOM: ApiReply<RoomDetail> = {
  ok: false,
  status: 404,
  error: { code: 'not_found', message: '' },
};

/** 작업 하나: 작업 · 참여 · 살아 있는 참여 링크 */
export function useRoom(id: string) {
  return useLiveValue(`room:${id}`, () => api<RoomDetail>('GET', `/api/rooms/${id}`), ROOM_TOPICS);
}

/** 작업이 받은 것 · 넘긴 것 (H, 관리자) */
export function useHandoffs(id: string) {
  return useLiveValue(
    `room-handoffs:${id}`,
    () => api<HandoffList>('GET', `/api/rooms/${id}/handoffs`),
    ['workshop.room.handed'],
  );
}

/** 작업의 결과물(판과 함께) · 댓글 */
export function useBoard(id: string, live: boolean) {
  return useLiveValue(
    `room-board:${id}`,
    () => api<ItemBoard>('GET', `/api/rooms/${id}/board`),
    live ? ROOM_TOPICS : null,
  );
}

/** 작업 기억 (W3a): 회원 화면은 live=false */
export function useBrief(id: string, live: boolean) {
  return useLiveValue(
    `room-brief:${id}`,
    () => api<Brief>('GET', `/api/rooms/${id}/brief`),
    live ? ROOM_TOPICS : null,
  );
}

/** 결과물 하나: 버전마다 글 본문까지 */
export function useItem(id: string, live: boolean) {
  return useLiveValue(
    `room-item:${id}`,
    () => api<Item>('GET', `/api/room-items/${id}`),
    live ? ROOM_TOPICS : null,
  );
}

/** 디자인 작업의 Penpot 파일들 (W2d). Penpot을 부르는 읽기라 신호로 다시 읽지 않는다 */
export function usePenpotFiles(roomId: string) {
  return useLiveValue(
    `room-penpot:${roomId}`,
    () => api<PenpotFileList>('GET', `/api/rooms/${roomId}/penpot/files`),
    null,
  );
}

/** 카드뉴스 만들기에서 고를 템플릿 (W4b, 편집 권한 이상). 회원 화면도 같은 길이라 신호 없이 */
export function useCardTemplates(roomId: string) {
  return useLiveValue(
    `room-card-templates:${roomId}`,
    () => api<CardTemplates>('GET', `/api/rooms/${roomId}/card-templates`),
    null,
  );
}

/** 공간 전체의 참여 청함 (승인 화면) */
export function useRequestedGrants() {
  return useLiveValue(
    'grants:requested',
    () => api<GrantList>('GET', '/api/grants?state=requested'),
    ['workshop.grant.changed'],
  );
}

/** 작업의 요청 (W3b): 관리자는 모두, 회원은 자기 것 (회원 화면은 live=false) */
export function useRoomRequests(id: string, live: boolean) {
  return useLiveValue(
    `room-requests:${id}`,
    () => api<RoomRequestList>('GET', `/api/rooms/${id}/requests`),
    live ? ['workshop.request.changed'] : null,
  );
}

/** 공간의 기다리는 요청 (승인 화면) */
export function usePendingRequests() {
  return useLiveValue(
    'room-requests:pending',
    () => api<RoomRequestList>('GET', '/api/room-requests?state=pending'),
    ['workshop.request.changed'],
  );
}

/** 작업의 발행 계획 (W4c): 관리자는 신호로, 회원 화면은 처음과 쓴 뒤에만 */
export function useRoomPublishes(id: string, live: boolean) {
  return useLiveValue(
    `room-publishes:${id}`,
    () => api<PublishList>('GET', `/api/rooms/${id}/publishes`),
    live ? ['workshop.publish.changed'] : null,
  );
}

/** 공간의 기다리는 발행 계획 (승인 화면) */
export function usePendingPublishes() {
  return useLiveValue(
    'publishes:pending',
    () => api<PublishList>('GET', '/api/publishes?state=pending'),
    ['workshop.publish.changed'],
  );
}

/** 보낼 수 있는 구독 흐름 (관리자만 부른다): 구독이 바뀌는 신호는 받지 않고 열 때 읽는다 */
export function usePublishPlaces() {
  return useLiveValue(
    'publish-places',
    () => api<PublishPlaces>('GET', '/api/publish-places'),
    null,
  );
}

/** 회원의 대화 (W3c, 회원 화면만): 신호 없이 읽고, 일하는 중이면 화면이 몇 초마다 다시 읽는다 */
export function useTalk(id: string) {
  return useLiveValue(`room-talk:${id}`, () => api<Talk>('GET', `/api/rooms/${id}/talk`), null);
}

/** 참여자의 AI 토큰 (W3d): 바뀜을 알리는 신호가 없어 처음과 만들기 · 끊기 뒤에만 읽는다 */
export function useRoomKeys(id: string) {
  return useLiveValue(
    `room-keys:${id}`,
    () => api<RoomKeyList>('GET', `/api/rooms/${id}/keys`),
    null,
  );
}

/** 템플릿 (W4a) */
const TEMPLATE_TOPICS = ['workshop.template.changed'];

export function useTemplates() {
  return useLiveValue(
    'templates',
    () => api<TemplateList>('GET', '/api/templates'),
    TEMPLATE_TOPICS,
  );
}

/** 템플릿 하나: 버전들 · 회고의 제안들 */
export function useTemplate(id: string) {
  return useLiveValue(
    `template:${id}`,
    () => api<TemplateDetail>('GET', `/api/templates/${id}`),
    TEMPLATE_TOPICS,
  );
}

/** 작업이 고른 템플릿 (세 개까지) */
export function useRoomTemplates(id: string) {
  return useLiveValue(
    `room-templates:${id}`,
    () => api<RoomTemplates>('GET', `/api/rooms/${id}/templates`),
    TEMPLATE_TOPICS,
  );
}
