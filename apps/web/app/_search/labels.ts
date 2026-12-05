import type { Subscription } from './types';

// 구독 메일의 값 → 화면 문구 (docs/검색.md 13d)
export const CADENCE: Record<Subscription['cadence'], string> = {
  daily: '매일',
  weekly: '매주 금요일',
  once: '한 번',
};

export const FORMAT: Record<Subscription['format'], string> = {
  newsletter: '정리한 글',
  list: '자료 목록',
  calendar: '날짜순 달력',
};
