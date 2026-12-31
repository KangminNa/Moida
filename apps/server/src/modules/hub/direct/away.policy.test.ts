import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeskUse } from '../../platform';
import { AwayPolicy } from './away.policy';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 31, 9, minute));
const left = (minute: number): DeskUse => ({ at: at(minute), using: false });
const using: DeskUse = { at: at(30), using: true };

test('답을 기다리면 컴퓨터를 놓은 지 3분 뒤에 보낸다', () => {
  assert.deepEqual(AwayPolicy.due('wait', at(10), [left(12)]), at(15));
  assert.deepEqual(AwayPolicy.due('wait', at(10), [left(2)]), at(5), '이미 오래 비웠으면 바로');
});

test('자리를 비운 사이 끝나거나 오류로 멈추면 보낸다', () => {
  assert.deepEqual(AwayPolicy.due('done', at(10), [left(9)]), at(12));
  assert.deepEqual(AwayPolicy.due('fail', at(10), [left(2)]), at(5));
});

test('끝난 뒤로 컴퓨터를 만졌으면 본 것이라 보내지 않는다', () => {
  assert.equal(AwayPolicy.due('done', at(10), [left(12)]), null);
  assert.equal(AwayPolicy.due('fail', at(10), [left(2), left(12)]), null, '다른 컴퓨터라도');
});

test('어느 컴퓨터든 쓰는 중이면 보내지 않는다. 가장 늦게 놓은 컴퓨터부터 센다', () => {
  assert.equal(AwayPolicy.due('wait', at(10), [left(2), using]), null);
  assert.deepEqual(AwayPolicy.due('wait', at(10), [left(2), left(12)]), at(15));
});

test('컴퓨터를 쓰는지 알 수 없으면 3분만 기다렸다 보낸다', () => {
  assert.deepEqual(AwayPolicy.due('wait', at(10), []), at(13));
  assert.deepEqual(AwayPolicy.due('done', at(10), []), at(13));
});

test('일하는 중 · 사람이 멈춤 · 조용함은 알리지 않는다', () => {
  for (const state of ['work', 'halt', 'quiet'] as const)
    assert.equal(AwayPolicy.due(state, at(10), [left(2)]), null);
});
