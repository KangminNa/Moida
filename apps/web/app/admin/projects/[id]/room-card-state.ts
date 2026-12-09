import type { RoomActivity } from '../../../_task/types';
import type { BoardRoom } from '../../../_workshop/types';

/** 작업 카드의 머리: 종류와 그 종류가 쓰는 도구 */
export const ROOM_CARD_KINDS: Record<string, string> = {
  browser: '브라우저 · 조사',
  design: '디자인 · Penpot',
  code: '코드 · GitHub',
  video: '영상 · ffmpeg',
  blog: '글',
};

/** 일하는 중일 때 기다리는 것 (종류마다) */
const WORKING: Record<string, string> = {
  browser: '조사 기다림',
  design: '시안 기다림',
  code: '코드 기다림',
  video: '영상 기다림',
};

// 작업 카드의 상태 (2026-12-09 프로젝트 화면): 도는 일이 있으면 종류마다 기다리는 것, 승인 · 고르기를 기다리면 "고르기 기다림",
// 결과가 있으면 "끝남", 아직 없으면 "대기" (workspace-state.ts의 네 상태를 카드의 말로)
export function roomCardState(
  room: BoardRoom,
  activity: RoomActivity | null,
): { key: 'working' | 'waiting' | 'done' | 'idle'; label: string } {
  if (activity?.state === 'waiting') return { key: 'waiting', label: '고르기 기다림' };
  if (activity?.state === 'working')
    return { key: 'working', label: WORKING[room.kind] ?? '일하는 중' };
  return room.last ? { key: 'done', label: '끝남' } : { key: 'idle', label: '대기' };
}
