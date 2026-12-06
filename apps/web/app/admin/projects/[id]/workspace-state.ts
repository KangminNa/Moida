import type { RoomActivity } from '../../../_task/types';
import type { BoardRoom } from '../../../_workshop/types';

/** 작업공간에서 작업 하나의 상태: 도는 일 · 승인 기다림 · 결과 있음 · 아직 없음 */
export type WorkspaceStateKey = 'working' | 'waiting' | 'done' | 'idle';

const LABELS: Record<WorkspaceStateKey, string> = {
  working: '일하는 중',
  waiting: '승인 기다림',
  done: '결과 있음',
  idle: '대기',
};

// 작업공간의 상태 (콘솔 K2a, docs/작업장.md 19.4): 도는 일이 있으면 task의 activity가 정하고,
// 없으면 workshop의 마지막 버전이 있는지로 정한다
export function workspaceState(
  room: BoardRoom,
  activity: RoomActivity | null,
): { key: WorkspaceStateKey; label: string } {
  const key: WorkspaceStateKey = activity ? activity.state : room.last ? 'done' : 'idle';
  return { key, label: LABELS[key] };
}
