import type { CalendarRange } from './types';

// 캘린더의 날짜 칸 (캘린더 C2, 2026-12-11). 날짜는 이 브라우저의 시간대로 묶는다 (일정을 만들 때도 이 시간대를 적는다)

/** 그날 0시 */
export const startOfDay = (at: Date) => new Date(at.getFullYear(), at.getMonth(), at.getDate());
export const addDays = (at: Date, n: number) =>
  new Date(at.getFullYear(), at.getMonth(), at.getDate() + n);
const two = (n: number) => String(n).padStart(2, '0');
/** "YYYY-MM-DD" (날짜 입력 칸 · 주소의 값) */
export const dayKey = (at: Date) =>
  `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
/** "HH:MM" (시각 입력 칸) */
export const timeKey = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`;
/** "YYYY-MM-DD" → 그날 0시. 모양이 틀리면 null */
export function dayOf(text: string | null | undefined): Date | null {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '');
  if (!hit) return null;
  const at = new Date(Number(hit[1]), Number(hit[2]) - 1, Number(hit[3]));
  return Number.isNaN(at.getTime()) ? null : at;
}
/** 날짜 칸 + 시각 칸 → 시각 */
export function joinDayTime(day: string, time: string): Date | null {
  const at = dayOf(day);
  const hit = /^(\d{2}):(\d{2})$/.exec(time);
  if (!at || !hit) return null;
  return new Date(at.getFullYear(), at.getMonth(), at.getDate(), Number(hit[1]), Number(hit[2]));
}
/** 시각 → "14:00" */
export const clock = (iso: string) => timeKey(new Date(iso));

/** 보이는 달의 칸: 그달 1일이 든 주의 월요일부터 6주 (42일) */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** 그날이 든 주 (월요일부터 7일) */
export function weekGrid(day: Date): Date[] {
  const start = addDays(startOfDay(day), -((day.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** 칸 하나에 보일 줄 */
export type DayLine = {
  key: string;
  /** 정렬 · 시각 표시 (하루 종일은 null) */
  at: string | null;
  title: string;
  kind: 'event' | 'feed';
  /** 일정이면 그 일정 (고치기), 자동화 · 끝까지 모드면 갈 곳 */
  eventId: string | null;
  href: string | null;
  label: string | null;
};

/**
 * 날짜 칸마다의 줄: 하루 종일 일정은 걸친 날마다, 시각 일정은 시작한 날에, 자동화 · 끝까지 모드는 그 시각의 날에.
 * 하루 종일이 앞, 나머지는 시각 순
 */
export function linesByDay(
  range: CalendarRange | null,
  feedLabels: Record<string, string>,
): Map<string, DayLine[]> {
  const days = new Map<string, DayLine[]>();
  const add = (day: Date, line: DayLine) => {
    const key = dayKey(day);
    days.set(key, [...(days.get(key) ?? []), line]);
  };
  for (const e of range?.events ?? []) {
    const base = { title: e.title, kind: 'event' as const, eventId: e.id, href: null, label: null };
    if (!e.allDay) {
      add(new Date(e.startsAt), { ...base, key: `e:${e.id}:${e.occurrenceAt}`, at: e.startsAt });
      continue;
    }
    const end = new Date(e.endsAt).getTime();
    for (let day = startOfDay(new Date(e.startsAt)); day.getTime() < end; day = addDays(day, 1))
      add(day, { ...base, key: `e:${e.id}:${e.occurrenceAt}:${dayKey(day)}`, at: null });
  }
  for (const f of range?.feeds ?? [])
    add(new Date(f.at), {
      key: `f:${f.source}:${f.link}:${f.at}`,
      at: f.at,
      title: f.title,
      kind: 'feed',
      eventId: null,
      href: f.link,
      label: feedLabels[f.source] ?? null,
    });
  for (const list of days.values()) list.sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''));
  return days;
}

/** 칸들의 기간: 첫날 0시부터 마지막 날 다음 0시까지 */
export function spanOf(grid: readonly Date[]): { from: Date; to: Date } {
  const first = grid[0] ?? startOfDay(new Date());
  const last = grid[grid.length - 1] ?? first;
  return { from: first, to: addDays(last, 1) };
}
