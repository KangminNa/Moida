import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { scheduleLabel } from './schedule-label.ts';

// 스케줄 주기 한 줄 (자동화 목록 · 대화의 자동화 칩)

const daily = {
  enabled: true,
  trigger: 'time',
  mode: 'daily',
  atTime: '09:30',
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  everyHours: null,
};

describe('scheduleLabel', () => {
  test('손으로 · 꺼짐 · 앞 레시피 뒤가 주기보다 먼저다', () => {
    assert.equal(scheduleLabel({ ...daily, trigger: 'manual', enabled: false }), '손으로');
    assert.equal(scheduleLabel({ ...daily, enabled: false }), '꺼짐');
    assert.equal(scheduleLabel({ ...daily, trigger: 'after' }), '앞 레시피 뒤');
    const arrive = { ...daily, trigger: 'arrive', mode: 'minutely', everyMinutes: 5 };
    assert.equal(scheduleLabel(arrive), '새것이 오면 · 5분마다 확인');
    assert.equal(scheduleLabel({ ...arrive, enabled: false }), '꺼짐');
  });

  test('매일은 요일을 줄여 적는다: 날마다는 생략, 평일, 그 밖은 요일 글자', () => {
    assert.equal(scheduleLabel(daily), '매일 09:30');
    assert.equal(scheduleLabel({ ...daily, weekdays: [1, 2, 3, 4, 5] }), '매일 09:30 · 평일');
    assert.equal(scheduleLabel({ ...daily, weekdays: [1, 3, 5] }), '매일 09:30 · 월수금');
  });

  test('시간마다 · 분마다 · 한 번', () => {
    assert.equal(scheduleLabel({ ...daily, mode: 'hourly', everyHours: 6 }), '6시간마다');
    assert.equal(scheduleLabel({ ...daily, mode: 'minutely', everyMinutes: 15 }), '15분마다');
    assert.equal(scheduleLabel({ ...daily, mode: 'once', runAt: null }), '한 번');
    assert.match(
      scheduleLabel({ ...daily, mode: 'once', runAt: '2026-12-01T00:30:00Z' }),
      /^한 번 · /,
    );
  });
});
