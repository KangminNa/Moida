import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CheckRun, CopyCheck } from '../../_hub/types';
import { checkWords } from './check-words.ts';

const run = (state: CheckRun['state'], more: Partial<CheckRun> = {}): CheckRun => ({
  id: 'a',
  state,
  prepare: 'pnpm install',
  test: 'pnpm test',
  commit: null,
  exit: null,
  ms: null,
  tail: '',
  testFiles: 0,
  error: null,
  updatedAt: '2026-12-23T00:00:00.000Z',
  ...more,
});
const words = (last: CheckRun | null, more: Partial<CopyCheck> = {}) => {
  const said = checkWords({ last, baseline: null, stale: null, ...more });
  return said && [said.line, ...said.notes];
};

test('돌리지 않은 것은 말이 없고, 상태마다 한 줄', () => {
  assert.equal(words(null), null);
  assert.deepEqual(words(run('waiting')), ['차례 기다림']);
  assert.deepEqual(words(run('passed', { ms: 72_400, testFiles: 0 })), ['통과 · 1분 12초']);
  assert.deepEqual(words(run('passed', { ms: 300 })), ['통과 · 1초']);
  assert.deepEqual(words(run('broken', { error: 'pnpm이 없어요', ms: 10 })), [
    '돌리지 못함 · pnpm이 없어요',
  ]);
});

test('실패는 시작한 상태와 견주고, 고친 테스트와 바뀐 코드를 알린다', () => {
  const failed = run('failed', { ms: 2000, testFiles: 2 });
  assert.deepEqual(words(failed, { baseline: run('failed'), stale: true }), [
    '실패 · 2초',
    '시작할 때도 실패',
    '테스트 파일 2개 고침',
    '테스트한 뒤 코드가 바뀜',
  ]);
  assert.deepEqual(words(run('failed'), { baseline: run('passed') }), ['실패', '시작할 때는 통과']);
  assert.deepEqual(words(run('failed'), { baseline: run('testing') }), [
    '실패',
    '시작한 상태에서도 확인하는 중',
  ]);
});
