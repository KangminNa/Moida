import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskNames } from './desk-names';
import type { DeskNode } from './desk-tree';

// 이름으로 누를 곳 찾기 (D1c-2, docs/허브.md 5m장)

const node = (depth: number, role: string, name: string, over: Partial<DeskNode> = {}) =>
  ({ depth, role, name, enabled: true, focus: false, secure: false, ...over }) as DeskNode;
const tree = (...nodes: DeskNode[]) => nodes.map((n, i) => ({ ...n, ref: `d${i + 1}` }));
const refs = (all: DeskNode[], name: string, row: string | null = null) =>
  DeskNames.pick(all, name, row).map((n) => n.ref);

const LIST = tree(
  node(0, 'window', '재고'),
  node(1, 'heading', '저장'),
  node(1, 'row', '거치대 화이트 15'),
  node(2, 'text', '거치대 화이트'),
  node(2, 'button', '수정'),
  node(1, 'row', '거치대 블랙 7'),
  node(2, 'text', '거치대 블랙'),
  node(2, 'button', '수정'),
  node(1, 'button', '저장하지 않음'),
  node(1, 'button', ' 저장 '),
);

test('이름이 똑같은 것만, 읽는 글보다 누르는 것을', () => {
  assert.deepEqual(refs(LIST, '저장'), ['d10']);
  assert.deepEqual(refs(LIST, '저장하지'), []);
});

test('여럿이면 줄의 글로 가린다. 가릴 수 없으면 여럿 그대로', () => {
  assert.deepEqual(refs(LIST, '수정'), ['d5', 'd8']);
  assert.deepEqual(refs(LIST, '수정', '거치대 블랙'), ['d8']);
  assert.deepEqual(refs(LIST, '수정', '거치대'), [], '일부만 같은 줄은 아니다');
  assert.deepEqual(refs(LIST, '수정', '없는 품목'), []);
  assert.deepEqual(refs(LIST, '수정', '거치대 블랙 7'), ['d8'], '줄 전체의 글');
});

test('비슷한 이름의 줄 · 검색 칸에 친 글 · 다른 줄의 글로는 누르지 않는다', () => {
  const black = [node(2, 'group', ''), node(3, 'text', '블랙'), node(3, 'button', '수정')];
  const xl = [node(2, 'group', ''), node(3, 'text', '블랙 XL'), node(3, 'button', '수정')];
  const top = [node(0, 'window', '재고'), node(1, 'textbox', '검색', { value: '블랙' })];
  const list = node(1, 'list', '');
  assert.deepEqual(refs(tree(...top, list, ...xl), '수정', '블랙'), []);
  assert.deepEqual(refs(tree(...top, list, ...xl, ...black), '수정', '블랙'), ['d9']);
  assert.deepEqual(refs(tree(...top, list, ...black, ...xl), '수정', '블랙 XL'), ['d9']);
  // 단추가 화면 밖으로 잘린 줄의 글이 다른 줄의 단추를 고르지 않는다
  assert.deepEqual(
    refs(
      tree(
        list,
        node(2, 'group', ''),
        node(3, 'text', '화이트'),
        node(3, 'button', '수정'),
        ...black.slice(0, 2),
      ),
      '수정',
      '블랙',
    ),
    [],
  );
});

test('떠 있는 메뉴의 것이 먼저', () => {
  const all = tree(
    node(0, 'button', '복사'),
    node(0, 'menuitem', '복사', { popup: true }),
    node(0, 'menuitem', '붙이기', { popup: true }),
  );
  assert.deepEqual(refs(all, '복사'), ['d2']);
});

test('나올 때까지 기다리고, 없거나 여럿이거나 꺼져 있으면 누르지 않는다', async () => {
  let reads = 0;
  const late = [{ nodes: [] }, { nodes: tree(node(0, 'button', '저장', { enabled: false })) }];
  const desk = {
    call: async () => late[reads++] ?? { nodes: LIST },
  } as unknown as DeskClient;
  const slow = Array(20).fill({ nodes: tree(node(0, 'text', '불러오는 중…')) });
  const names = new DeskNames(desk, async () => {});
  const w = { window: 'w', app: 'a', title: '' };
  const { signal } = new AbortController();
  assert.equal((await names.find(w, '저장', null, signal)).ref, 'd10');
  assert.equal(reads, 3);
  late.push(...slow);
  assert.equal(
    (await names.find(w, '저장', null, signal)).ref,
    'd10',
    '불러오는 동안은 더 기다린다',
  );
  await assert.rejects(names.find(w, '수정', '없는 품목', signal), /줄이 지금 화면에 없어요/);
  const one = {
    call: async () => ({ nodes: LIST.slice(0, 5) }),
  } as unknown as DeskClient;
  await assert.rejects(
    new DeskNames(one, async () => {}).find(w, '수정', '거치대 블랙', signal),
    /줄이 지금 화면에 없어요/,
    '하나뿐이어도 다른 줄의 것은 누르지 않는다',
  );
  const code = (e: unknown) => e instanceof HandError && e.code;
  await assert.rejects(names.find(w, '수정', null, signal), (e) => code(e) === 'ambiguous');
  await assert.rejects(names.find(w, '없는 단추', null, signal), (e) => code(e) === 'not_found');
});
