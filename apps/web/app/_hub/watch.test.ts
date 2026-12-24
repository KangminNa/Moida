import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchLine } from './watch.ts';

test('지켜보기의 모습과 까닭을 한 줄로 쓴다. 모르는 까닭도 빈 줄이 되지 않는다', () => {
  assert.equal(watchLine({ state: 'watching', reason: null }), '지켜보는 중');
  assert.equal(
    watchLine({ state: 'paused', reason: 'other_chat' }),
    '잠시 멈춤 · 다른 대화가 열려 있어요',
  );
  assert.match(watchLine({ state: 'stopped', reason: 'unseen' }), /확인하지 못해/);
  assert.equal(watchLine({ state: 'stopped', reason: '새 까닭' }), '끝났어요');
});
