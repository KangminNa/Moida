// 캘린더의 값 → 화면 문구 (캘린더 C2, 2026-12-11)

export const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일'];

/** 자동화 · 끝까지 모드의 시각 (CalendarFeeds의 source) */
export const FEED_LABELS: Record<string, string> = {
  schedule: '자동화',
  project_run: '끝까지 모드',
};

/** 미리 알림을 고르는 칸 (서버는 0~10080분, 3개까지) */
export const REMIND_CHOICES = [0, 10, 30, 60, 1440] as const;
export const REMIND_MAX = 3;

/** 10 → "10분 전", 0 → "시작할 때" */
export function remindText(minutes: number): string {
  if (minutes === 0) return '시작할 때';
  if (minutes % 1440 === 0) return `${minutes / 1440}일 전`;
  if (minutes % 60 === 0) return `${minutes / 60}시간 전`;
  return `${minutes}분 전`;
}

export const REPEAT_LABELS: Record<string, string> = {
  none: '반복 안 함',
  daily: '매일',
  weekly: '매주',
  monthly: '매달',
};

/** 서버의 반복(jsonb)을 칸 값으로. 모르는 모양이면 반복 없음 */
export function repeatOf(repeat: unknown): { every: string; weekdays: number[]; until: string } {
  const r = (repeat ?? {}) as Record<string, unknown>;
  const every = typeof r.every === 'string' && r.every in REPEAT_LABELS ? r.every : 'none';
  const weekdays = Array.isArray(r.weekdays)
    ? r.weekdays.filter((d): d is number => typeof d === 'number')
    : [];
  return { every, weekdays, until: typeof r.until === 'string' ? r.until : '' };
}
