import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listOf, sideOf } from './work-side.ts';

test('오른쪽 칸: 가운데에서 보는 것을 따르고, 코드가 없는 작업은 화면, 새 작업은 컴퓨터 목록', () => {
  assert.equal(sideOf('chat', true, true), 'branch');
  assert.equal(sideOf('changes', true, true), 'branch');
  assert.equal(sideOf('files', true, true), 'files');
  assert.equal(sideOf('chat', true, false), 'screen');
  assert.equal(sideOf('files', true, false), 'screen'); // 남의 작업의 주소로 열어도
  assert.equal(sideOf('chat', false, false), 'branch');
});

test('목록을 코드 화면이 그리는 탭은 파일 · 브랜치뿐', () => {
  assert.deepEqual((['files', 'branch', 'acts', 'screen', 'pc'] as const).map(listOf), [
    'files',
    'changes',
    null,
    null,
    null,
  ]);
});
