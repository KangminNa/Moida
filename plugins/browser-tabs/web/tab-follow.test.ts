import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TabFollow } from './tab-follow.ts';

// 긴 물음의 새 탭 따라가기 (2026-11-29): 서버 흘려받기(screen-stream.ts)와 같은 규칙

const A = { id: 'A', url: 'https://example.com/' };
const B = { id: 'B', url: 'https://new.example/' };
const C = { id: 'C', url: 'https://newer.example/' };

test('처음 목록은 새 탭이 아니고, 그 뒤에 생긴 탭 가운데 목록의 앞(가장 최근)으로 옮긴다', () => {
  const follow = new TabFollow();
  assert.equal(follow.next([A], 0), null);
  assert.equal(follow.next([A], 1_000), null);
  assert.equal(follow.next([C, B, A], 2_000), 'C');
  assert.equal(follow.next([C, B, A], 3_000), null, '한 번 본 탭은 다시 옮기지 않는다');
});

test('아직 빈 탭은 주소가 생길 때까지 기다린다', () => {
  const follow = new TabFollow();
  follow.next([A], 0);
  assert.equal(follow.next([{ id: 'B', url: 'about:blank' }, A], 1_000), null);
  assert.equal(follow.next([B, A], 2_000), 'B');
});

test('사람이 탭을 고른 직후에 생긴 탭은 본 것으로만 둔다', () => {
  const follow = new TabFollow();
  follow.next([A], 0);
  follow.picked(10_000);
  assert.equal(follow.next([B, A], 11_000), null);
  assert.equal(follow.next([B, A], 13_000), null, '그 뒤에도 옮기지 않는다');
  assert.equal(follow.next([C, B, A], 13_000), 'C', '고르고 2초가 지나면 다시 따라간다');
});
