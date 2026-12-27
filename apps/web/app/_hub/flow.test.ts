import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowLine } from './flow.ts';

const flow = {
  hubName: '회사 노트북',
  site: 'mail.example.com',
  state: 'watching',
  reason: null,
} as const;

test('어느 컴퓨터가 어디를 확인하는지 쓰고, 쉬면 까닭을 붙인다. 모르는 까닭도 빈 줄이 되지 않는다', () => {
  assert.equal(flowLine(flow), '회사 노트북 · mail.example.com');
  assert.match(flowLine({ ...flow, state: 'paused', reason: 'login' }), /로그인이 풀려서/);
  assert.match(flowLine({ ...flow, state: 'stopped', reason: 'changed' }), /다시 배우라고/);
  assert.match(flowLine({ ...flow, state: 'paused', reason: '새 까닭' }), /쉬고 있어요/);
});
