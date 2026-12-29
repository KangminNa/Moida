import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PageShot } from '../../_hub/types';
import { shotPairs, shotTroubles } from './shot-pairs.ts';

const at = (min: number) => `2026-12-29T10:${String(min).padStart(2, '0')}:00.000Z`;
const shot = (min: number, side: PageShot['side'], more: Partial<PageShot> = {}): PageShot => ({
  id: `${min}-${side}`,
  chatId: 'c',
  rivalId: null,
  side,
  path: '/login',
  width: 390,
  height: 844,
  wide: 0,
  status: 200,
  errors: 0,
  blocked: 0,
  more: false,
  note: null,
  createdAt: at(min),
  ...more,
});
const ids = (pairs: ReturnType<typeof shotPairs>) =>
  pairs.map((p) => [p.width, p.before?.id ?? null, p.after?.id ?? null]);

test('마지막 고친 뒤와 그 앞의 고치기 전을 짝짓는다', () => {
  const shots = [
    shot(1, 'before'),
    shot(1, 'before', { width: 1280, id: 'big' }),
    shot(2, 'after'),
    shot(3, 'after'),
  ];
  assert.deepEqual(ids(shotPairs(shots, at(0), null)), [
    [1280, 'big', null],
    [390, '1-before', '3-after'],
  ]);
});

test('회차마다 그 회차에 찍은 것만, 앞 회차의 고치기 전은 이어 쓴다', () => {
  const shots = [shot(1, 'before'), shot(2, 'after'), shot(12, 'after')];
  assert.deepEqual(ids(shotPairs(shots, at(0), at(10))), [[390, '1-before', '2-after']]);
  assert.deepEqual(ids(shotPairs(shots, at(10), null)), [[390, '1-before', '12-after']]);
  assert.deepEqual(shotPairs(shots, at(20), null), []);
});

test('문제 한 줄', () => {
  const s = shot(1, 'before', { wide: 184, errors: 2, status: 500 });
  assert.deepEqual(shotTroubles(s, '버튼이 칸을 넘음'), [
    '버튼이 칸을 넘음',
    '옆으로 184px 넘침',
    '응답 500',
    '콘솔 오류 2개',
  ]);
  assert.deepEqual(shotTroubles(shot(1, 'after'), null), []);
});
