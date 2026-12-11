import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dayKey,
  dayOf,
  joinDayTime,
  linesByDay,
  monthGrid,
  spanOf,
  weekGrid,
} from './calendar-days.ts';
import type { CalendarRange } from './types';

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

test('달 칸: 1일이 든 주의 월요일부터 42일, 주는 월요일부터 7일', () => {
  const grid = monthGrid(local(2026, 12, 11));
  assert.equal(grid.length, 42);
  assert.equal(dayKey(grid[0] as Date), '2026-11-30');
  assert.equal(dayKey(grid[41] as Date), '2027-01-10');
  const week = weekGrid(local(2026, 12, 13));
  assert.equal(dayKey(week[0] as Date), '2026-12-07');
  assert.equal(spanOf(week).to.getTime(), local(2026, 12, 14).getTime());
});

test('날짜 · 시각 칸 읽기: 모양이 틀리면 null', () => {
  assert.equal(dayOf('2026-12-11')?.getTime(), local(2026, 12, 11).getTime());
  assert.equal(dayOf('12/11'), null);
  assert.equal(joinDayTime('2026-12-11', '09:30')?.getTime(), local(2026, 12, 11, 9, 30).getTime());
  assert.equal(joinDayTime('2026-12-11', '9시'), null);
});

test('날짜마다의 줄: 하루 종일은 걸친 날마다 앞에, 나머지는 시각 순', () => {
  const event = (id: string, starts: Date, ends: Date, allDay: boolean) =>
    ({
      id,
      title: id,
      allDay,
      startsAt: starts.toISOString(),
      endsAt: ends.toISOString(),
      occurrenceAt: starts.toISOString(),
    }) as unknown as CalendarRange['events'][number];
  const range = {
    events: [
      event('회의', local(2026, 12, 11, 14), local(2026, 12, 11, 15), false),
      event('휴가', local(2026, 12, 11), local(2026, 12, 13), true),
    ],
    feeds: [
      {
        source: 'schedule',
        title: '아침 정리',
        at: local(2026, 12, 11, 9).toISOString(),
        link: '/admin/schedules',
      },
    ],
  } as unknown as CalendarRange;
  const days = linesByDay(range, { schedule: '자동화' });
  assert.deepEqual(
    days.get('2026-12-11')?.map((l) => l.title),
    ['휴가', '아침 정리', '회의'],
  );
  assert.deepEqual(
    days.get('2026-12-12')?.map((l) => l.title),
    ['휴가'],
  );
  assert.equal(days.get('2026-12-13'), undefined, '끝 날 0시는 걸치지 않는다');
  assert.equal(days.get('2026-12-11')?.[1]?.label, '자동화');
});
