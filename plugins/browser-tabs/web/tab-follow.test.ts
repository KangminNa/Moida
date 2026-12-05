import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TabFollow } from './tab-follow.ts';

// 긴 물음의 앞 탭 따라가기 (2026-12-05): 서버 흘려받기(screen-stream.ts)와 같은 규칙

const A = { id: 'A', url: 'https://example.com/' };
const B = { id: 'B', url: 'https://new.example/' };

test('처음 목록은 옮기지 않고, 맨 앞 탭이 바뀔 때만 그 탭으로', () => {
  const follow = new TabFollow();
  assert.equal(follow.next([A]), null);
  assert.equal(follow.next([A]), null);
  assert.equal(follow.next([B, A]), 'B', '새 탭이 앞에 왔다');
  assert.equal(follow.next([B, A]), null, '그대로면 옮기지 않는다');
  assert.equal(follow.next([A, B]), 'A', 'Chrome에서 앞 탭을 바꿨다');
});

test('아직 빈 탭은 주소가 생길 때까지 기다린다', () => {
  const follow = new TabFollow();
  follow.next([A]);
  assert.equal(follow.next([{ id: 'B', url: 'about:blank' }, A]), null);
  assert.equal(follow.next([B, A]), 'B');
});
