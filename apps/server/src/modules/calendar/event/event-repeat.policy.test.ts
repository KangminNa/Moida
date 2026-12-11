import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { EventRepeat } from './event-repeat.policy';

// 반복 펼치기 (캘린더 C1): 매일 · 매주 · 매달 · 마지막 날 · 서머타임
const at = (iso: string) => new Date(iso);
const iso = (dates: Date[]) => dates.map((d) => d.toISOString());

describe('EventRepeat', () => {
  test('반복 없음: 기간 안이면 시작 하나', () => {
    const event = {
      starts_at: at('2031-01-06T01:00:00Z'),
      time_zone: 'Asia/Seoul',
      repeat: { every: 'none' },
    };
    assert.equal(
      EventRepeat.starts(event, at('2031-01-06T00:00:00Z'), at('2031-01-07T00:00:00Z'), 10).length,
      1,
    );
    assert.equal(
      EventRepeat.starts(event, at('2031-01-07T00:00:00Z'), at('2031-01-08T00:00:00Z'), 10).length,
      0,
    );
  });

  test('매일 · 마지막 날(그날 포함)까지', () => {
    const event = {
      starts_at: at('2031-01-06T01:00:00Z'),
      time_zone: 'Asia/Seoul',
      repeat: { every: 'daily', until: '2031-01-08' },
    };
    assert.deepEqual(
      iso(EventRepeat.starts(event, at('2031-01-01T00:00:00Z'), at('2031-02-01T00:00:00Z'), 10)),
      ['2031-01-06T01:00:00.000Z', '2031-01-07T01:00:00.000Z', '2031-01-08T01:00:00.000Z'],
    );
  });

  test('매주: 요일이 없으면 시작한 요일', () => {
    const rule = EventRepeat.of({ every: 'weekly' }, at('2031-01-08T01:00:00Z'), 'Asia/Seoul');
    assert.deepEqual(rule.weekdays, [3]);
  });

  test('매달: 그 날짜가 없는 달은 건너뛴다', () => {
    const event = {
      starts_at: at('2031-01-31T00:00:00Z'),
      time_zone: 'UTC',
      repeat: { every: 'monthly' },
    };
    assert.deepEqual(
      iso(EventRepeat.starts(event, at('2031-01-01T00:00:00Z'), at('2031-05-01T00:00:00Z'), 10)),
      ['2031-01-31T00:00:00.000Z', '2031-03-31T00:00:00.000Z'],
    );
  });

  test('서머타임이 바뀌어도 벽시계 시각이 같다 (뉴욕 9시)', () => {
    const event = {
      starts_at: at('2031-03-08T14:00:00Z'),
      time_zone: 'America/New_York',
      repeat: { every: 'daily' },
    };
    assert.deepEqual(
      iso(EventRepeat.starts(event, at('2031-03-08T00:00:00Z'), at('2031-03-11T00:00:00Z'), 10)),
      ['2031-03-08T14:00:00.000Z', '2031-03-09T13:00:00.000Z', '2031-03-10T13:00:00.000Z'],
    );
  });

  test('모르는 반복 · 시작보다 앞선 마지막 날은 거절', () => {
    assert.throws(() => EventRepeat.of({ every: 'yearly' }, at('2031-01-06T00:00:00Z'), 'UTC'));
    assert.throws(() =>
      EventRepeat.of({ every: 'daily', until: '2030-12-31' }, at('2031-01-06T00:00:00Z'), 'UTC'),
    );
  });
});
