import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SecretBox } from '../../platform';
import { FunctionSchedule } from './function-schedule.policy';
import { FunctionToken } from './function-token.policy';

// 앱 함수의 스케줄 다음 때와 호출 토큰 (docs/앱함수.md 3 · 4장)

describe('앱 함수 스케줄', () => {
  test('N분마다는 지난 때에서 N분 뒤', () => {
    const at = new Date('2026-11-28T00:00:00Z');
    assert.equal(
      FunctionSchedule.next({ every_minutes: 15 }, at)?.toISOString(),
      '2026-11-28T00:15:00.000Z',
    );
  });

  test('매일은 그 지역 시각의 다음 HH:MM (서울 03:10 = UTC 18:10)', () => {
    const spec = { daily: '03:10', time_zone: 'Asia/Seoul' };
    assert.equal(
      FunctionSchedule.next(spec, new Date('2026-11-28T10:00:00Z'))?.toISOString(),
      '2026-11-28T18:10:00.000Z',
    );
    assert.equal(
      FunctionSchedule.next(spec, new Date('2026-11-28T18:10:00Z'))?.toISOString(),
      '2026-11-29T18:10:00.000Z',
      '그 때 바로면 다음 날',
    );
  });

  test('서머타임이 있는 시간대는 그날의 오프셋으로', () => {
    const spec = { daily: '09:00', time_zone: 'America/New_York' };
    assert.equal(
      FunctionSchedule.next(spec, new Date('2026-07-01T00:00:00Z'))?.toISOString(),
      '2026-07-01T13:00:00.000Z',
    );
    assert.equal(
      FunctionSchedule.next(spec, new Date('2026-12-01T00:00:00Z'))?.toISOString(),
      '2026-12-01T14:00:00.000Z',
    );
  });

  test('틀린 모양 · 없는 스케줄은 null', () => {
    assert.equal(FunctionSchedule.next(null, new Date()), null);
    assert.equal(FunctionSchedule.next({ daily: '3시' }, new Date()), null);
  });
});

describe('호출 토큰', () => {
  const box = SecretBox.fromEnv({ MOIDA_SECRET_KEY: SecretBox.newKey() });
  const token = new FunctionToken(box);
  const appA = '0190c0de-0000-7000-8000-00000000000a';
  const appB = '0190c0de-0000-7000-8000-00000000000b';
  const now = new Date('2026-11-28T00:00:00Z');

  test('그 앱 · 회원 · 함수를 풀고, 만료 · 다른 앱으로 바꾼 토큰은 null', () => {
    const issued = token.issue({ appId: appA, spaceId: appB, memberId: null, fn: 'pay' }, 20, now);
    assert.deepEqual(token.read(`Bearer ${issued}`, now), {
      appId: appA,
      spaceId: appB,
      memberId: null,
      fn: 'pay',
    });
    assert.equal(token.read(`Bearer ${issued}`, new Date(now.getTime() + 21_000)), null);
    assert.equal(token.read(`Bearer ${appB}${issued.slice(appA.length)}`, now), null);
    assert.equal(token.read(issued, now), null, 'Bearer가 아니면 null');
  });
});
