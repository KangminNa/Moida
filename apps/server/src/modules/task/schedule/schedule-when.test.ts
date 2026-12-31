import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import { Schedule } from './schedule';
import { ScheduleRequest } from './schedule-request.policy';

// 컴퓨터를 고른 스케줄 (2026-12-31, docs/허브.md 8r장): 꺼져 있으면 기다리고, 늦으면 건너뛴다. DB 없이 돈다

const at = (iso: string) => new Date(iso);
const HUB = '01990000-0000-7000-8000-000000000001';
const OTHER = '01990000-0000-7000-8000-000000000002';
/** 매일 09:00 UTC, 11월 10일 08:00에 켰다 */
const open = (more: object = {}) =>
  Schedule.open(
    '01990000-0000-7000-8000-000000000009',
    {
      title: '업무 일지',
      enabled: true,
      mode: 'daily',
      at_minute: 9 * 60,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      time_zone: 'UTC',
      instruction: '업무 일지를 쓴다',
      daily_max: 3,
      target_hub_id: HUB,
      ...more,
    },
    at('2026-11-10T08:00:00Z'),
  );
const next = (s: Schedule) => s.unsaved.next_run_at?.toISOString() ?? null;

describe('컴퓨터를 고른 스케줄 (8r장)', () => {
  test('늘 대화로 보내고, 다른 곳을 고르면 거절한다. 서버의 스케줄은 기다릴 시간을 두지 않는다', () => {
    assert.equal(open().destination, 'chat');
    assert.throws(() => open({ destination: 'task' }), RuleViolation);
    assert.equal(open({ target_hub_id: null, grace_minutes: 30 }).unsaved.grace_minutes, null);
  });

  test('꺼져 있으면 1분마다 다시 보고, 켜지면 본래 시각의 일로 한 번 돈다', () => {
    const s = open();
    assert.equal(s.giveUp(at('2026-11-10T09:00:10Z')), null);
    s.await(at('2026-11-10T09:00:10Z'));
    assert.equal(next(s), '2026-11-10T09:01:10.000Z');
    s.await(at('2026-11-10T13:00:00Z'));
    assert.equal(s.giveUp(at('2026-11-10T13:01:00Z')), null, '다음 차례 전이다');
    assert.equal(s.fire(at('2026-11-10T13:01:00Z')).toISOString(), '2026-11-10T09:00:00.000Z');
    assert.equal(next(s), '2026-11-11T09:00:00.000Z');
  });

  test('다음 차례가 오면 앞 차례는 건너뛰고 온 차례를 본다. 며칠 꺼져 있었어도 한 번만', () => {
    const s = open();
    s.await(at('2026-11-10T09:00:10Z'));
    assert.equal(s.giveUp(at('2026-11-11T09:00:05Z'))?.toISOString(), '2026-11-10T09:00:00.000Z');
    assert.equal(next(s), '2026-11-11T09:00:00.000Z', '방금 온 차례를 놓치지 않는다');
    const long = open();
    assert.ok(long.giveUp(at('2026-11-17T12:00:00Z')));
    assert.equal(next(long), '2026-11-17T09:00:00.000Z');
    assert.equal(long.giveUp(at('2026-11-17T12:00:00Z')), null);
  });

  test('기다릴 시간을 정했으면 그만큼만. 기다리지 않기도 5분은 본다', () => {
    const half = open({ grace_minutes: 30 });
    assert.equal(half.giveUp(at('2026-11-10T09:30:00Z')), null);
    assert.ok(half.giveUp(at('2026-11-10T09:30:01Z')));
    assert.equal(next(half), '2026-11-11T09:00:00.000Z');
    const never = open({ grace_minutes: 0 });
    assert.equal(never.giveUp(at('2026-11-10T09:04:00Z')), null);
    assert.ok(never.giveUp(at('2026-11-10T09:05:01Z')));
  });

  test('한 번 실행은 하루까지 기다리고, 건너뛰면 꺼진다', () => {
    const once = open({ mode: 'once', at_minute: null, run_at: at('2026-11-10T09:00:00Z') });
    assert.equal(once.giveUp(at('2026-11-11T09:00:00Z')), null);
    assert.ok(once.giveUp(at('2026-11-11T09:00:01Z')));
    assert.deepEqual([once.enabled, next(once)], [false, null]);
  });

  test('컴퓨터를 바꾸면 앞 대화를 놓고, 대화에서 만들면 그 대화의 컴퓨터를 쓴다', () => {
    const s = open();
    s.bindChat(OTHER);
    s.configure({ ...s.unsaved, title: '이름만' }, at('2026-11-10T08:00:00Z'));
    assert.equal(s.chatId, OTHER);
    s.configure({ ...s.unsaved, target_hub_id: OTHER }, at('2026-11-10T08:00:00Z'));
    assert.equal(s.chatId, null);

    const born = open({ target_hub_id: null, destination: 'chat' });
    born.bornIn(OTHER, HUB);
    assert.deepEqual([born.hubId, born.chatId], [HUB, OTHER]);
    const elsewhere = open();
    elsewhere.bornIn(OTHER, OTHER);
    assert.deepEqual([elsewhere.hubId, elsewhere.chatId], [HUB, null], '다른 컴퓨터를 골랐다');
  });

  test('요청 이름에서 스케줄과 예정 시각을 읽는다', () => {
    const s = open();
    const slot = at('2026-11-10T09:00:00Z');
    const name = s.requestIdFor(slot);
    assert.equal(ScheduleRequest.sourceOf(name), s.id);
    assert.equal(ScheduleRequest.slotOf(name)?.getTime(), slot.getTime());
    assert.equal(ScheduleRequest.slotOf(`chat:${s.id}:1`), null);
  });
});
