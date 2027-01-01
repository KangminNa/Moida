import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RoutineStep } from '../routine-book';
import { fixSteps, TeachWrong } from './teach-fix';
import { EACH, UNREAD } from './teach-steps';
import { guessName, seenLine, startUrl, teachLines } from './teach-view';

// 보여 준 차례를 읽는 줄과 말로 고치기 (docs/허브.md 8r-2장)

const LEAVE: readonly RoutineStep[] = [
  { press: '부재' },
  { press: '연차', from: '구분', of: ['연차', '반차', '외근'] },
  { type: '날짜' },
  { press: '임시 보관' },
];

test('보여 준 차례를 사람이 읽는 줄로: 고른 것은 늘 같게, 쓴 것은 할 때마다', () => {
  assert.deepEqual(
    teachLines(LEAVE).map((l) => [l.n, l.on, l.what, l.pick, l.flip]),
    [
      [1, '부재', '누르기', null, null],
      [2, '구분', '연차 고르기', 'same', 'each'],
      [3, '날짜', '쓰기', 'each', null],
      [4, '임시 보관', '누르기', null, null],
    ],
  );
  assert.deepEqual(LEAVE.map(seenLine), [
    '부재 누르기',
    '구분에서 연차 고르기',
    '날짜 쓰기 (쓴 글은 저장 안 함)',
    '임시 보관 누르기',
  ]);
  const [icon, field] = teachLines([{ press: UNREAD }, { type: '' }]);
  assert.deepEqual([icon?.on, icon?.unread], ['이름을 못 읽은 곳', true]);
  assert.deepEqual([field?.on, field?.unread], ['이름을 못 읽은 칸', true]);
});

test('늘 같게 ↔ 할 때마다: 되돌리면 보여 줄 때 고른 것으로', () => {
  const [, each] = fixSteps(LEAVE, [{ n: 2, to: 'each' }]);
  assert.deepEqual(each, {
    ...{ from: '구분', of: ['연차', '반차', '외근'] },
    ...{ press: EACH, each: true, was: '연차' },
  });
  const now = fixSteps(LEAVE, [{ n: 2, to: 'each' }]) as RoutineStep[];
  assert.equal(teachLines(now)[1]?.flip, 'same');
  assert.deepEqual(fixSteps(now, [{ n: 2, to: 'same' }])[1], LEAVE[1]);
  assert.deepEqual(fixSteps(now, [{ n: 2, to: 'same', text: '반차' }])[1], {
    ...{ press: '반차', from: '구분', of: ['연차', '반차', '외근'] },
  });
  const wrote = fixSteps(LEAVE, [{ n: 3, to: 'same', text: '매달 1일' }]);
  assert.deepEqual(wrote[2], { type: '날짜', always: '매달 1일' });
  assert.deepEqual(fixSteps(wrote as RoutineStep[], [{ n: 3, to: 'each' }])[2], { type: '날짜' });
});

test('고칠 수 없는 것은 까닭을 말한다. 번호는 모두 고치기 전의 것', () => {
  const wrong = (c: Parameters<typeof fixSteps>[1]) => () => fixSteps(LEAVE, c);
  assert.throws(wrong([{ n: 9, to: 'drop' }]), TeachWrong);
  assert.throws(wrong([{ n: 1, to: 'name' }]), /이름이 필요해요/);
  assert.throws(wrong([{ n: 2, to: 'same', text: '병가' }]), /연차 · 반차 · 외근/);
  assert.throws(wrong([{ n: 3, to: 'same' }]), /늘 쓸 글이 필요해요/);
  assert.throws(wrong([1, 2, 3, 4].map((n) => ({ n, to: 'drop' as const }))), /남는 동작이 없어요/);
  const out = fixSteps(LEAVE, [
    { n: 1, to: 'drop' },
    { n: 2, to: 'name', text: '종류' },
  ]);
  assert.deepEqual([out[0], out[1]], [null, { ...LEAVE[1], from: '종류' }]);
});

test('이름 없이 시작하면 양식을 연 것과 마지막에 누른 것으로, 주소에는 물음표 뒤를 남기지 않는다', () => {
  assert.equal(guessName(LEAVE), '부재 · 임시 보관');
  assert.equal(guessName([{ press: '새로고침' }]), '새로고침');
  assert.equal(guessName([{ type: '메모' }]), '보여 준 일');
  assert.equal(startUrl('https://gw.example/a/b?sid=7#/list?x=1'), 'https://gw.example/a/b#/list');
  assert.equal(startUrl('https://gw.example/a#token=abc'), 'https://gw.example/a');
  assert.equal(startUrl('chrome://settings'), '');
});
