import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderOf, seatOf, workLists } from './work-list.ts';

const chat = (id: string, targetHubId: string | null, more: object = {}) => ({
  id,
  state: 'done',
  ask: null as string | null,
  targetHubId,
  projectId: null as string | null,
  workDir: null as string | null,
  title: id,
  last: null,
  ownerId: null as string | null,
  ...more,
});
const projects = [
  { id: 'p1', name: '쇼핑몰', slug: 'shop' },
  { id: 'p2', name: 'moida', slug: 'moida' },
];
const list = [
  chat('report', 'h1'),
  chat('pay', 'h1', { workDir: '/Users/me/code/shop-api' }),
  chat('ask', null),
  chat('login', 'h2', { workDir: 'C:\\code\\Shop-API' }),
  chat('cart', 'h1', { projectId: 'p1', workDir: '/Users/me/code/cart' }),
  chat('map', null, { projectId: 'p1' }),
];
const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);

test('세 묶음: 폴더 없는 컴퓨터 작업 · 프로젝트 · 서버의 대화', () => {
  const lists = workLists(list, projects);
  assert.deepEqual(ids(lists.desk), ['report']);
  assert.deepEqual(ids(lists.talk), ['ask']);
  assert.deepEqual(
    lists.projects.map((g) => [g.name, g.id, ids(g.rows)]),
    [
      ['shop-api', null, ['pay', 'login']], // 컴퓨터가 달라도 같은 이름의 폴더면 하나
      ['쇼핑몰', 'p1', ['cart', 'map']], // 폴더가 있어도 이어 둔 프로젝트가 먼저
      ['moida', 'p2', []], // 세션이 없어도 보인다
    ],
  );
});

test('폴더 이름이 프로젝트의 이름 · 주소와 같으면 그 프로젝트로, 직접 연 세션도', () => {
  const rows = [chat('a', 'h1', { workDir: '/w/shop' })];
  const lists = workLists(rows, projects, [{ folder: 'Moida' }, { folder: '' }]);
  assert.deepEqual(
    lists.projects.map((g) => [g.name, g.rows.length, g.direct.length]),
    [
      ['쇼핑몰', 1, 0],
      ['moida', 0, 1],
      ['직접 연 세션', 0, 1],
    ],
  );
});

test('프로젝트의 +: 내 컴퓨터의 최근 폴더, 없으면 서버에서 프로젝트만', () => {
  const [folder, shop, moida] = workLists(list, projects).projects;
  assert.ok(folder && shop && moida);
  const seat = (target: string | null, dir: string | null, projectId: string | null) => ({
    target,
    dir,
    projectId,
  });
  assert.deepEqual(seatOf(folder, [{ id: 'h2' }]), seat('h2', 'C:\\code\\Shop-API', null));
  assert.deepEqual(seatOf(folder, []), seat(null, null, null)); // 남의 컴퓨터의 폴더로는 시작하지 않는다
  assert.deepEqual(seatOf(shop, [{ id: 'h1' }]), seat('h1', '/Users/me/code/cart', 'p1'));
  assert.deepEqual(seatOf(moida, [{ id: 'h1' }]), seat('server', null, 'p2'));
});

test('Alt ↑↓의 차례는 보이는 차례와 같다', () => {
  assert.deepEqual(ids(orderOf(list, 'work', [], projects)), [
    'report',
    'pay',
    'login',
    'cart',
    'map',
    'ask',
  ]);
  assert.deepEqual(ids(orderOf(list, 'pc', [{ id: 'h1', name: '회사' }]))[0], 'ask');
});
