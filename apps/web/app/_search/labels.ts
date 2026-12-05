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

// 검색 첫 화면의 고르는 말 (E안). 누르면 그 말로 검색한다
export const CATEGORIES = ['행사', '여행', '정책', '날씨', '교통', '생활'] as const;

export const EXAMPLES = [
  '아이랑 갈 만한 겨울 축제',
  '이번 달 무료 전시',
  '제주 12월 행사',
] as const;
