import type { AppOutcome } from './types';

/** 화면을 보며 한 일을 못 끝낸 까닭 (D1c-1) */
export const DID_WHY: Record<AppOutcome['why'][number]['code'], string> = {
  not_found: '누를 곳을 못 찾음',
  no_change: '눌러도 화면이 그대로',
  loading: '기다려도 안 열림',
  loop: '같은 동작 되풀이',
  gave_up: '모델이 못 한다고 함',
  timeout: '시간이 다 됨',
  blocked: '권한이 없거나 막힌 앱',
  no_answer: '모델이 답하지 못함',
};
