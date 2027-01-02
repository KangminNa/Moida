import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoutineStep } from '../routine-book';
import { another, changedIn, type Heard, joinSteps, type LeftOff } from './teach-join';

// 사람이 이어서 한 것을 정답지에 끼우기 (docs/허브.md 8r-3장)

const SAVED: readonly RoutineStep[] = [
  { press: '부재' },
  { press: '등록' },
  { press: '연차', from: '구분', of: ['외근', '연차'] },
  { press: '오후', from: '단위', of: ['오전', '오후'] },
  { type: '날짜' },
  { press: '임시 보관' },
];
const FIELDS = new Set(['구분', '단위', '날짜', '근무지']);
const at = (step: RoutineStep, more: Partial<Heard> = {}): Heard => ({
  ...{ step, must: false, from: null, fields: FIELDS },
  ...more,
});
const left = (did: readonly RoutineStep[], more: Partial<LeftOff> = {}): LeftOff => ({
  ...{ did, lost: new Set<string>(), why: '', first: FIELDS },
  ...more,
});
const NONE = new Set<string>();
const PLACE = { press: '본사', from: '근무지' };
const SAVE = { press: '임시 보관' };

test('저장을 누른 뒤에 알게 된 필수 칸은 저장 앞에 넣는다', () => {
  const out = joinSteps({ steps: SAVED }, left(SAVED), [at(PLACE, { must: true }), at(SAVE)], NONE);
  assert.deepEqual(out?.steps, [...SAVED.slice(0, 5), PLACE, SAVE]);
  assert.deepEqual(out?.added, [PLACE]);
});

test('Moda가 이름을 대며 멈췄으면 필수 표시가 없어도 넣고, 아니면 한 번은 적어만 둔다', () => {
  const did = SAVED.slice(0, 5);
  const heard = [at(PLACE), at(SAVE)];
  const said = joinSteps({ steps: SAVED }, left(did, { why: '근무지를 모릅니다' }), heard, NONE);
  assert.equal(said?.added.length, 1);
  const once = joinSteps({ steps: SAVED }, left(did), heard, NONE);
  assert.deepEqual(once?.steps, SAVED);
  assert.deepEqual(once?.eyed, [{ kind: 'field', on: '근무지' }]);
  assert.equal(joinSteps({ steps: SAVED }, left(did), heard, new Set(['근무지']))?.added.length, 1);
});

test('사람이 되돌린 것은 다시 넣지 않는다', () => {
  const heard = [at(PLACE, { must: true }), at(SAVE)];
  const out = joinSteps({ steps: SAVED, undone: ['근무지'] }, left(SAVED), heard, NONE);
  assert.deepEqual(out?.steps, SAVED);
});

test('이름이 바뀐 단추는 바꾸고, 저장 뒤에 뜬 창의 단추는 저장 뒤에 넣는다', () => {
  const did = SAVED.slice(0, 5);
  const renamed = { press: '임시 저장' };
  const lost = new Set(['임시 보관']);
  const out = joinSteps({ steps: SAVED }, left(did, { lost }), [at(renamed)], NONE);
  assert.deepEqual(out?.steps, [...did, renamed]);
  assert.deepEqual(out?.gone, [SAVE]);
  const box = { press: '알리지 않고 저장' };
  const asked = joinSteps({ steps: SAVED }, left(SAVED), [at(SAVE), at(box, { from: 0 })], NONE);
  assert.deepEqual(asked?.steps, [...SAVED, box]);
});

test('상관없는 누르기는 버리고, 새 메뉴는 그 자리에 넣는다', () => {
  const noise = at({ press: '방해 금지' });
  const heard = [noise, at(PLACE, { must: true }), at(SAVE)];
  assert.deepEqual(joinSteps({ steps: SAVED }, left(SAVED), heard, NONE)?.added, [PLACE]);
  const menu = [at({ press: '인사' }), ...SAVED.slice(1).map((s, i) => at(s, { from: i }))];
  const lost = new Set(['부재']);
  const out = joinSteps({ steps: SAVED }, left([], { lost, first: NONE }), menu, NONE);
  assert.deepEqual(out?.steps, [{ press: '인사' }, ...SAVED.slice(1)]);
});

test('막힌 것을 두고 다른 일을 했으면 배우지 않는다', () => {
  const other = new Set(['일정 이름', '종류']);
  const team = [
    at({ press: '팀 일정' }),
    at({ press: '일정 추가' }, { from: 0 }),
    at({ type: '일정 이름' }, { fields: other, must: true }),
    at(SAVE, { fields: other, from: 1 }),
  ];
  assert.equal(joinSteps({ steps: SAVED }, left(SAVED), team, NONE), null);
  // 같은 메뉴에서 이름이 비슷한 다른 양식
  const again = [
    at({ press: '부재' }),
    at({ press: '단체 등록' }, { from: 0 }),
    at({ press: '연차', from: '구분' }, { from: 1 }),
    at(SAVE),
  ];
  assert.equal(joinSteps({ steps: SAVED }, left(SAVED), again, NONE), null);
});

test('늘 고르던 것을 바꾼 칸만 적는다', () => {
  const half = { press: '오전', from: '단위', of: ['오전', '오후'] };
  const no = () => false;
  assert.deepEqual(changedIn(SAVED, SAVED, [half, SAVE], no), [
    { kind: 'value', on: '단위', was: '오후', now: '오전' },
  ]);
  // 할 일의 말대로 다르게 골랐던 것 · 다른 양식의 같은 이름 · 할 때마다 정하는 칸
  const mine = [{ press: '종일', from: '단위' }];
  assert.deepEqual(changedIn(SAVED, mine, [half], no), []);
  assert.deepEqual(changedIn(SAVED, SAVED, [{ ...half, of: ['개', '상자'] }], no), []);
  assert.deepEqual(changedIn(SAVED, SAVED, [{ type: '날짜' }], no), []);
  assert.equal(another(SAVED, [{ press: '등록' }, half]), true);
  assert.equal(another(SAVED, [{ press: '수정' }, half]), false);
});
