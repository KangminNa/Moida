import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSteps, findRepos, firstPlace, NO_COMPUTER, placeOf, type RepoRow } from './work-add.ts';

const hub = (id: string, online: boolean) => ({ id, online });
const row = (name: string, about = ''): RepoRow => ({
  ...{ name, closed: true, about, at: null, here: null },
});

test('처음 고를 컴퓨터: 보던 것이 켜져 있으면 그것, 아니면 켜진 첫 컴퓨터', () => {
  const hubs = [hub('a', false), hub('b', true), hub('c', true)];
  assert.equal(firstPlace(hubs, 'c', true), 'c');
  assert.equal(firstPlace(hubs, 'a', true), 'b');
  // 켜진 것이 없으면 관리자만 컴퓨터 없이
  assert.equal(firstPlace([hub('a', false)], 'a', true), NO_COMPUTER);
  assert.equal(firstPlace([hub('a', false)], 'a', false), null);
});

test('저장소 찾기: 낱말이 이름이나 설명에 모두 있어야 한다', () => {
  const rows = [row('my-team/shop-web', '쇼핑몰 화면'), row('my-team/shop-api'), row('me/notes')];
  const names = (text: string) => findRepos(rows, text).map((r) => r.name);
  assert.deepEqual(names('SHOP 화면'), ['my-team/shop-web']);
  assert.equal(names('  ').length, 3);
  assert.deepEqual(names('없는것'), []);
});

test('받을 자리는 받는 폴더 + 저장소 이름', () => {
  assert.equal(placeOf('~/code', 'my-team/shop-web'), '~/code/shop-web');
  assert.equal(placeOf('C:\\Users\\me\\code\\', 'me/notes'), 'C:\\Users\\me\\code/notes');
  assert.equal(placeOf('~/code', null), '~/code');
});

test('받는 단계: 지금보다 앞은 끝난 것. 있던 폴더를 열면 받는 단계가 없다', () => {
  const get = {
    ...{ name: 'a/b', to: '~/code/b', own: false, step: 'receive' as const, percent: 64 },
    ...{ error: null, free: null, folder: null, projectId: null, note: null },
  };
  const steps = addSteps(get, '회사 PC');
  assert.deepEqual(
    steps.map((s) => s.state),
    ['past', 'now', 'next', 'next'],
  );
  assert.equal(steps[1]?.label, '회사 PC로 코드 받기 · 64%');
  assert.deepEqual(
    addSteps({ ...get, own: true, step: 'register' }, '회사 PC').map((s) => s.state),
    ['past', 'now'],
  );
});
