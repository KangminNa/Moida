import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  folderName,
  kidState,
  mergeLabel,
  railFind,
  railGroups,
  railOrder,
  railShown,
  workState,
} from './work-rail.ts';

const chat = (id: string, state: string, targetHubId: string | null, more: object = {}) => ({
  id,
  state,
  ask: null as string | null,
  targetHubId,
  projectId: null as string | null,
  workDir: null as string | null,
  title: id,
  last: null,
  ownerId: null as string | null,
  ...more,
});
const hubs = [{ id: 'h1', name: '회사 PC' }];
const projects = [{ id: 'p1', name: '쇼핑몰' }];
const list = [
  chat('a', 'done', null),
  chat('b', 'working', 'h1', { projectId: 'p1' }),
  chat('c', 'waiting_approval', 'gone', { title: '부산 맛집' }),
  chat('d', 'done', 'h1', { ask: '누가 보나요?', workDir: 'C:\\work\\shop' }),
  chat('e', 'failed', 'h1'),
];
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

test('상태: 묻고 끝난 것은 답을 기다림, 승인은 검토할 것', () => {
  assert.deepEqual(list.map(workState), ['ok', 'run', 'review', 'ask', 'fail']);
  assert.equal(workState({ state: 'working', ask: '앞 물음' }), 'run');
  assert.deepEqual(
    ['done', 'cancelled', 'queued'].map((s) => kidState(s)),
    ['ok', 'fail', 'run'],
  );
});

test('상태로 묶기: 답을 기다림 → 일하는 중 → 검토할 것 → 끝남, 빈 묶음 빼기', () => {
  assert.deepEqual(
    railGroups(list, 'state', hubs).map((g) => [g.name, ids(g.parts[0]?.rows ?? [])]),
    [
      ['답을 기다림', ['d']],
      ['일하는 중', ['b']],
      ['검토할 것', ['c']],
      ['끝남', ['a', 'e']],
    ],
  );
  assert.deepEqual(ids(railOrder(list.slice(0, 2), 'state', hubs)), ['b', 'a']);
});

test('컴퓨터 › 프로젝트로 묶기: 프로젝트 없는 것이 먼저, 없으면 작업 폴더 이름', () => {
  assert.deepEqual(
    railGroups(list, 'pc', hubs, projects).map((g) => [
      g.name,
      g.count,
      g.parts.map((p) => [p.name, ids(p.rows)]),
    ]),
    [
      ['서버', 1, [[null, ['a']]]],
      [
        '회사 PC',
        3,
        [
          [null, ['e']],
          ['쇼핑몰', ['b']],
          ['shop', ['d']],
        ],
      ],
      ['없는 컴퓨터', 1, [[null, ['c']]]],
    ],
  );
  assert.deepEqual(ids(railOrder(list, 'pc', hubs, projects)), ['a', 'e', 'b', 'd', 'c']);
});

test('앱에서 연 이 컴퓨터(?pc=)는 맨 위로', () => {
  const names = (first: string) => railGroups(list, 'pc', hubs, projects, first).map((g) => g.name);
  assert.deepEqual(names('h1'), ['회사 PC', '서버', '없는 컴퓨터']);
  assert.equal(names('nope')[0], '서버');
});

test('펴 둘 줄: 끝난 것만 접고 지금 보는 것은 남긴다', () => {
  const rows = [chat('1', 'done', null), chat('2', 'working', null)].concat(
    ['3', '4', '5'].map((id) => chat(id, 'done', null)),
  );
  assert.deepEqual(ids(railShown(rows, '5', 2)), ['1', '2', '3', '5']);
});

test('찾기 · 폴더 이름', () => {
  assert.deepEqual(ids(railFind(list, ' 맛집 ')), ['c']);
  assert.equal(railFind(list, '').length, list.length);
  assert.equal(folderName('/Users/me/shop/'), 'shop');
  assert.equal(folderName(null), null);
});

test('나눈 일: 끝났어도 충돌이면 볼 것이 남고, 합치기의 결과를 짧게 알린다', () => {
  assert.equal(kidState('done', 'merged'), 'ok');
  assert.equal(kidState('done', 'conflict'), 'review');
  assert.equal(kidState('running', null), 'run');
  assert.equal(mergeLabel('waiting'), '합치는 중');
  assert.equal(mergeLabel('left'), '합치지 못함');
  assert.equal(mergeLabel(null), null);
  // 고르지 않은 후보 (O4b)
  assert.equal(kidState('cancelled', 'passed'), 'ok');
  assert.equal(mergeLabel('closing'), '고르지 않음');
});

test('사람별: 준 차례(나부터)로 묶고 세션이 없는 사람은 뺀다', () => {
  const rows = [chat('x', 'done', 'h1', { ownerId: 'u1' }), chat('y', 'done', null)];
  const people = [
    { ownerId: 'u1', name: '민지' },
    { ownerId: null, name: '관리자' },
    { ownerId: 'u2', name: '수진' },
  ];
  const groups = railGroups(rows, 'who', hubs, projects, null, people);
  assert.deepEqual(
    groups.map((g) => [g.key, g.name, g.count]),
    [
      ['u1', '민지', 1],
      ['admin', '관리자', 1],
    ],
  );
});
