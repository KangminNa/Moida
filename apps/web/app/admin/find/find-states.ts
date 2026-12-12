import type { WebFind } from '../../_task/types';

/** 찾기의 상태 → 화면 문구 */
export const STATE_LABELS: Readonly<Record<WebFind['state'], string>> = {
  queued: '기다리는 중',
  running: '찾는 중',
  done: '다 됨',
  failed: '멈춤',
};
