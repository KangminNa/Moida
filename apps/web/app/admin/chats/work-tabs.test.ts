import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  besideOf,
  closeTab,
  closeView,
  openDirect,
  openTab,
  readTabs,
  stepIn,
  TABS_MAX,
  type WorkTabs,
  writeTabs,
} from './work-tabs.ts';

const A = '01900000-0000-7000-8000-00000000000a';
const B = '01900000-0000-7000-8000-00000000000b';
const C = '01900000-0000-7000-8000-00000000000c';
const CHAT = { pane: 'chat', part: null, file: null } as const;

test('주소의 탭: 대화 id만 · 겹침 없이 · 보던 것이 없으면 마지막', () => {
  const tabs = readTabs(new URLSearchParams(`open=${A},nope,${B},${A}&at=${C}&split=1`));
  assert.deepEqual(tabs, { open: [A, B], at: B, split: true, board: false, direct: null, ...CHAT });
  const back = writeTabs(new URLSearchParams('q=x'), tabs);
  assert.equal(back.get('q'), 'x');
  assert.deepEqual(readTabs(back), tabs);
  assert.deepEqual(readTabs(new URLSearchParams('')), {
    open: [],
    at: null,
    split: false,
    board: false,
    direct: null,
    ...CHAT,
  });
});

test('열기 · 닫기 · 나란히', () => {
  let tabs = openTab({ open: [], at: null, split: false, board: false, direct: null, ...CHAT }, A);
  tabs = openTab(tabs, B);
  tabs = openTab(tabs, A);
  assert.deepEqual(tabs.open, [A, B]);
  assert.equal(tabs.at, A);
  assert.equal(besideOf({ ...tabs, split: true }), B);
  assert.equal(besideOf(tabs), null);
  const closed = closeTab({ ...tabs, split: true }, A);
  assert.deepEqual(closed, { open: [B], at: B, split: false, board: false, direct: null, ...CHAT });
  let many: WorkTabs = {
    open: [] as readonly string[],
    at: null as string | null,
    split: false,
    board: false,
    direct: null,
    ...CHAT,
  };
  for (let i = 0; i < TABS_MAX + 2; i++) many = openTab(many, `${i}`);
  assert.equal(many.open.length, TABS_MAX);
});

test('나눈 일의 사본: 주소에 남고, 다른 세션으로 옮기면 세션의 것으로', () => {
  const tabs = readTabs(new URLSearchParams(`open=${A},${B}&at=${A}&pane=changes&part=${C}`));
  assert.equal(tabs.part, C);
  assert.equal(readTabs(writeTabs(new URLSearchParams(), tabs)).part, C);
  assert.equal(openTab(tabs, A).part, C);
  assert.equal(openTab(tabs, B).part, null);
  assert.equal(readTabs(new URLSearchParams(`open=${A}&pane=changes&part=x`)).part, null);
});

test('진행판: 주소에 남고, 세션을 열면 닫히고, 나란히는 쉰다', () => {
  const board = readTabs(new URLSearchParams(`open=${A},${B}&at=${A}&split=1&view=board`));
  assert.equal(board.board, true);
  assert.equal(writeTabs(new URLSearchParams(), board).get('view'), 'board');
  assert.equal(besideOf(board), null);
  assert.equal(openTab(board, B).board, false);
});

test('Alt ↑↓: 목록 차례로 앞 · 뒤, 끝에서 멈춤', () => {
  assert.equal(stepIn([A, B, C], B, 1), C);
  assert.equal(stepIn([A, B, C], C, 1), C);
  assert.equal(stepIn([A, B, C], A, -1), A);
  assert.equal(stepIn([A, B, C], null, 1), A);
  assert.equal(stepIn([], A, 1), null);
});

test('코드 화면: 연 파일까지 주소에 남고, 다른 세션으로 옮기면 대화로', () => {
  const at = `open=${A},${B}&at=${A}`;
  const code = readTabs(new URLSearchParams(`${at}&pane=changes&file=src/%ED%95%9C%EA%B8%80.ts`));
  assert.deepEqual([code.pane, code.file], ['changes', 'src/한글.ts']);
  assert.deepEqual(readTabs(writeTabs(new URLSearchParams(), code)), code);
  assert.equal(readTabs(new URLSearchParams(`${at}&pane=nope`)).pane, 'chat');
  assert.equal(openTab(code, A).file, 'src/한글.ts');
  assert.deepEqual([openTab(code, B).pane, openTab(code, B).file], ['chat', null]);
  assert.equal(closeTab(code, B).pane, 'changes');
  assert.equal(closeTab(code, A).pane, 'chat');
});

test('직접 연 세션: 주소에 남고, 열어 둔 작업은 그대로 두고, 닫으면 돌아간다', () => {
  const work = readTabs(new URLSearchParams(`open=${A},${B}&at=${A}&split=1&pane=files&file=a.ts`));
  const seen = openDirect(work, C);
  assert.deepEqual([seen.direct, seen.pane, seen.file, seen.at], [C, 'chat', null, A]);
  assert.equal(besideOf(seen), null);
  const code = { ...seen, pane: 'changes' as const, file: 'b.ts' };
  assert.deepEqual(readTabs(writeTabs(new URLSearchParams(), code)), code);
  assert.equal(readTabs(new URLSearchParams('session=../x')).direct, null);
  assert.deepEqual(closeView(code), { ...work, pane: 'chat', file: null });
  // 이어서 하면 그 대화가 열린다. 같은 작업으로 돌아와도 보던 파일이 섞이지 않는다
  assert.deepEqual([openTab(code, B).direct, openTab(code, A).pane], [null, 'chat']);
});
