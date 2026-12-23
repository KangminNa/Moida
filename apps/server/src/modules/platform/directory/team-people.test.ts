import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TeamNames } from './team-people';

const admin = { ownerId: null, name: '강민', left: false };
const a = { ownerId: 'a', name: '민수', left: false };
const b = { ownerId: 'b', name: '민수', left: false };
const c = { ownerId: 'c', name: '김지은', left: false };

test('혼자면 이름을 붙이지 않는다. 여럿이면 부른 사람에 (나)', () => {
  assert.equal(new TeamNames([admin], null).nameOf(null), null);
  const names = new TeamNames([admin, a], 'a');
  assert.deepEqual(
    [names.nameOf(null), names.nameOf('a'), names.nameOf('없음')],
    ['강민', '민수(나)', null],
  );
});

test('이름은 한 칸에 들어가게 다듬는다', () => {
  const names = new TeamNames([admin, { ownerId: 'x', name: `가 | 나\n${'다'.repeat(90)}` }], null);
  const got = names.nameOf('x') ?? '';
  assert.match(got, /^가 나 다+$/);
  assert.equal(got.length, 40);
});

test('이름으로 찾기: 같은 이름은 번호로 가르고, 여럿이거나 없으면 고를 이름을 알린다', () => {
  const names = new TeamNames([admin, a, b, c], 'c');
  assert.deepEqual([names.nameOf('a'), names.nameOf('b')], ['민수 1', '민수 2']);
  assert.deepEqual(names.find('민수 2'), b);
  assert.deepEqual(names.find('지은'), c);
  assert.deepEqual(names.find('나'), c);
  assert.deepEqual(names.find(' 강민 '), admin);
  assert.throws(() => names.find('민수'), /민수 1, 민수 2$/);
  assert.throws(() => names.find('철수'), /없는 사람이에요.*강민, 민수 1, 민수 2, 김지은/);
});

test('지금 팀에 있는 사람: 내보낸 사람과 모르는 사람은 아니다. 이름은 남는다', () => {
  const names = new TeamNames([admin, { ...a, left: true }], null);
  assert.deepEqual(
    [names.present(null), names.present('a'), names.present('없음'), names.nameOf('a')],
    [true, false, false, '민수'],
  );
});
