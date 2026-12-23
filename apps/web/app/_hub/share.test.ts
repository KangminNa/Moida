import assert from 'node:assert/strict';
import { test } from 'node:test';
import { untilLabel, untilOf } from './share.ts';

const NOW = new Date(2026, 11, 31, 15, 0, 0);

test('1시간 · 오늘(자정, 해가 바뀌어도) · 거둘 때까지', () => {
  assert.equal(untilOf('hour', NOW), new Date(2026, 11, 31, 16).toISOString());
  assert.equal(untilOf('today', NOW), new Date(2027, 0, 1).toISOString());
  assert.equal(untilOf('open', NOW), null);
});

test('끝나는 때의 문구', () => {
  assert.equal(untilLabel(untilOf('hour', NOW), NOW), '16:00까지');
  assert.equal(untilLabel(untilOf('today', NOW), NOW), '오늘까지');
  assert.equal(untilLabel(null, NOW), '거둘 때까지');
  assert.equal(untilLabel(new Date(2027, 0, 3, 9).toISOString(), NOW), '1월 3일까지');
});
