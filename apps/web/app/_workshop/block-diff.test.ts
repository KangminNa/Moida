import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockDiff } from './block-diff.ts';

/** 차이를 "지금 문단 → 제안 문단"으로 */
const show = (current: string[], proposal: string[]) =>
  blockDiff(current, proposal).map(
    (h) =>
      `${current.slice(h.start, h.end).join('+') || '∅'}>${proposal.slice(h.afterStart, h.afterEnd).join('+') || '∅'}`,
  );

test('문단 비교: 같으면 차이 없음, 바꿈 · 더함 · 뺌은 차이 하나씩', () => {
  assert.deepEqual(show(['a', 'b'], ['a', 'b']), []);
  assert.deepEqual(show(['a', 'b', 'c'], ['a', 'B', 'c']), ['b>B']);
  assert.deepEqual(show(['a', 'c'], ['a', 'b', 'c']), ['∅>b']);
  assert.deepEqual(show(['a', 'b', 'c'], ['a', 'c']), ['b>∅']);
  assert.deepEqual(show([], ['a']), ['∅>a']);
});

test('문단 비교: 떨어진 차이는 따로, 붙은 뺌 · 더함은 하나로', () => {
  assert.deepEqual(show(['a', 'b', 'c', 'd', 'e'], ['A', 'b', 'c', 'D', 'e']), ['a>A', 'd>D']);
  assert.deepEqual(show(['a', 'b', 'c'], ['x', 'y', 'c']), ['a+b>x+y']);
});

test('문단 비교: 자리 · 열쇠. 받은 차이는 다시 견주면 사라진다', () => {
  const [hunk] = blockDiff(['a', 'b', 'c'], ['a', 'B', 'c']);
  assert.deepEqual([hunk?.start, hunk?.end, hunk?.afterStart, hunk?.afterEnd], [1, 2, 1, 2]);
  assert.equal(hunk?.key, JSON.stringify([['b'], ['B']]));
  assert.deepEqual(blockDiff(['a', 'B', 'c'], ['a', 'B', 'c']), []);
});
