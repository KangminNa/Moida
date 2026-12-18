import assert from 'node:assert/strict';
import { test } from 'node:test';
import { railFind, railGroups, railOrder } from './work-rail.ts';

const chat = (id: string, state: string, targetHubId: string | null, title = id) => ({
  id,
  state,
  targetHubId,
  title,
  last: null,
});
const hubs = [{ id: 'h1', name: '회사 PC' }];
const list = [
  chat('a', 'done', null),
  chat('b', 'working', 'h1'),
  chat('c', 'waiting_approval', 'gone', '부산 맛집'),
];

test('상태로 묶기: 일하는 중 → 기다림 → 끝남, 빈 묶음 빼기', () => {
  assert.deepEqual(
    railGroups(list, 'state', hubs).map((g) => [g.name, g.rows.map((r) => r.id)]),
    [
      ['일하는 중', ['b']],
      ['기다림', ['c']],
      ['끝남', ['a']],
    ],
  );
  assert.deepEqual(
    railOrder(list, 'state', hubs).map((c) => c.id),
    ['b', 'c', 'a'],
  );
});

test('컴퓨터로 묶기: 서버 → 허브 → 없는 컴퓨터', () => {
  assert.deepEqual(
    railGroups(list, 'pc', hubs).map((g) => [g.name, g.rows.map((r) => r.id)]),
    [
      ['서버', ['a']],
      ['회사 PC', ['b']],
      ['없는 컴퓨터', ['c']],
    ],
  );
});

test('앱에서 연 이 컴퓨터(?pc=)는 맨 위로', () => {
  const pc = hubs[0]?.id ?? '';
  assert.deepEqual(
    railGroups(list, 'pc', hubs, pc).map((g) => g.name),
    ['회사 PC', '서버', '없는 컴퓨터'],
  );
  assert.deepEqual(railGroups(list, 'pc', hubs, 'nope').map((g) => g.name)[0], '서버');
});

test('찾기: 이름으로 거르고 빈 글은 그대로', () => {
  assert.deepEqual(
    railFind(list, ' 맛집 ').map((c) => c.id),
    ['c'],
  );
  assert.equal(railFind(list, '').length, 3);
});
