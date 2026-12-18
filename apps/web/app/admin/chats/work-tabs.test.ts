import assert from 'node:assert/strict';
import { test } from 'node:test';
import { besideOf, closeTab, openTab, readTabs, stepIn, TABS_MAX, writeTabs } from './work-tabs.ts';

const A = '01900000-0000-7000-8000-00000000000a';
const B = '01900000-0000-7000-8000-00000000000b';
const C = '01900000-0000-7000-8000-00000000000c';

test('주소의 탭: 대화 id만 · 겹침 없이 · 보던 것이 없으면 마지막', () => {
  const tabs = readTabs(new URLSearchParams(`open=${A},nope,${B},${A}&at=${C}&split=1`));
  assert.deepEqual(tabs, { open: [A, B], at: B, split: true });
  const back = writeTabs(new URLSearchParams('q=x'), tabs);
  assert.equal(back.get('q'), 'x');
  assert.deepEqual(readTabs(back), tabs);
  assert.deepEqual(readTabs(new URLSearchParams('')), { open: [], at: null, split: false });
});

test('열기 · 닫기 · 나란히', () => {
  let tabs = openTab({ open: [], at: null, split: false }, A);
  tabs = openTab(tabs, B);
  tabs = openTab(tabs, A);
  assert.deepEqual(tabs.open, [A, B]);
  assert.equal(tabs.at, A);
  assert.equal(besideOf({ ...tabs, split: true }), B);
  assert.equal(besideOf(tabs), null);
  const closed = closeTab({ ...tabs, split: true }, A);
  assert.deepEqual(closed, { open: [B], at: B, split: false });
  let many = { open: [] as string[], at: null as string | null, split: false };
  for (let i = 0; i < TABS_MAX + 2; i++) many = { ...openTab(many, `${i}`) } as typeof many;
  assert.equal(many.open.length, TABS_MAX);
});

test('Alt ↑↓: 목록 차례로 앞 · 뒤, 끝에서 멈춤', () => {
  assert.equal(stepIn([A, B, C], B, 1), C);
  assert.equal(stepIn([A, B, C], C, 1), C);
  assert.equal(stepIn([A, B, C], A, -1), A);
  assert.equal(stepIn([A, B, C], null, 1), A);
  assert.equal(stepIn([], A, 1), null);
});
