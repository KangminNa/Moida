import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EditMark, Editor } from './hub-direct.view';
import { OverlapPolicy } from './overlap.policy';

const mark = (path: string, more: Partial<EditMark> = {}): EditMark => ({
  ...{ repo: 'github.com/acme/shop', tree: 'tree-a', path, at: new Date(1000), working: true },
  ...more,
});
const editor = (session: string, marks: EditMark[], more: Partial<Editor> = {}): Editor => ({
  ...{ hubId: 'h1', hub: 'PC', ownerId: null, tool: 'codex', session, chatId: null, marks },
  ...more,
});
const seen = (...editors: Editor[]) =>
  OverlapPolicy.find(editors).map((o) => [o.mine.session, o.other.session, o.kind, o.files]);

test('같은 폴더면 둘 다 일하는 중일 때만, 이어서 고친 것은 겹친 것이 아니다', () => {
  assert.deepEqual(seen(editor('a', [mark('x')]), editor('b', [mark('x')])), [
    ['a', 'b', 'folder', ['x']],
    ['b', 'a', 'folder', ['x']],
  ]);
  const ended = editor('a', [mark('x', { working: false })]);
  assert.deepEqual(seen(ended, editor('b', [mark('x')])), []);
});

test('다른 사본 · 다른 컴퓨터면 한쪽이 답을 마쳤어도', () => {
  const ended = editor('a', [mark('x', { working: false })]);
  const copy = editor('b', [mark('x', { tree: 'tree-b' })]);
  assert.deepEqual(seen(ended, copy)[0], ['a', 'b', 'copy', ['x']]);
  const far = editor('c', [mark('x')], { hubId: 'h2' });
  assert.equal(seen(ended, far)[0]?.[2], 'copy', '표시가 같아도 다른 컴퓨터');
  const [one] = OverlapPolicy.find([ended, copy]).filter((o) => o.mine === copy);
  assert.equal(one?.working, false, '상대가 일하는 중인지');
});

test('다른 저장소 · 다른 파일 · 원격 없는 저장소의 다른 컴퓨터 · 같은 대화는 겹치지 않는다', () => {
  const a = editor('a', [mark('x')]);
  const other = (more: Partial<EditMark>, who: Partial<Editor> = {}) =>
    editor('b', [mark('x', { tree: 'tree-b', ...more })], who);
  assert.deepEqual(seen(a, other({ repo: 'github.com/acme/other' })), []);
  assert.deepEqual(seen(a, other({ path: 'y' })), []);
  const local = { repo: 'local:0a1b2c3d4e5f' };
  assert.deepEqual(seen(editor('a', [mark('x', local)]), other(local, { hubId: 'h2' })), []);
  assert.equal(seen(editor('a', [mark('x', local)]), other(local)).length, 2);
  const chat = { chatId: 'c1', session: null, tool: 'moda' };
  assert.deepEqual(seen(editor('', [mark('x')], chat), other({}, chat)), [], '나눈 일 · 후보');
});

test('짝마다 하나: 파일이 늘어도 id가 같고, 최근에 고친 파일부터', () => {
  const a = editor('a', [mark('x'), mark('y')]);
  const at = (ms: number) => ({ tree: 'tree-b', at: new Date(ms) });
  const [one] = OverlapPolicy.find([a, editor('b', [mark('x', at(1))])]);
  const two = OverlapPolicy.find([a, editor('b', [mark('x', at(1)), mark('y', at(5))])]);
  assert.equal(two.length, 2);
  assert.deepEqual(new Set(two.map((o) => o.id)), new Set([one?.id]));
  const mine = two.find((o) => o.mine === a);
  assert.deepEqual([mine?.files, mine?.at.getTime()], [['y', 'x'], 5]);
});
