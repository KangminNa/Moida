'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type { CalendarRange, CalendarSetting } from './types';

/** 캘린더가 다시 읽는 신호: 일정, 자동화가 만든 작업(다음 시각), 끝까지 모드 */
const CALENDAR_TOPICS = ['calendar.event.changed', 'task.task.changed', 'task.project_run.changed'];

/** 기간 하나의 일정 · 자동화 · 끝까지 모드 (62일까지) */
export function useCalendarRange(from: Date, to: Date) {
  const query = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;
  return useLiveValue(
    `calendar:${from.toISOString()}:${to.toISOString()}`,
    () => api<CalendarRange>('GET', `/api/calendar?${query}`),
    CALENDAR_TOPICS,
  );
}

/** 캘린더 설정 (아침 알림 · 미리 알림 기본값 · 시간대). 바꾼 쪽이 reload로 다시 읽는다 */
export function useCalendarSetting() {
  return useLiveValue(
    'calendar-setting',
    () => api<CalendarSetting>('GET', '/api/calendar/settings'),
    null,
  );
}
