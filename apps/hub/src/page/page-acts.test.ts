import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PageActs } from './page-acts';

// 페이지를 글로 읽고 누를 때 사람에게 묻는 것 (docs/허브.md 6장). 브라우저 없이 요소의 모양만 흉내 낸다

const item = (n: number, name: string, more = {}) => ({
  n,
  id: n,
  frame: '',
  name,
  text: '',
  kind: 'press',
  button: true,
  search: false,
  url: null,
  secret: false,
  options: [],
  ...more,
});

function page(...list: ReturnType<typeof item>[]) {
  const items = new Map(list.map((i) => [i.n, i]));
  const asked: string[] = [];
  const tab = {
    dialog: null,
    moves: 0,
    url: async () => 'https://chat.example/x',
    act: async () => {},
    owner: () => null,
    on: async (_id: number, method: string) =>
      method === 'DOM.getContentQuads'
        ? { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }
        : method === 'Page.getLayoutMetrics'
          ? { cssVisualViewport: { pageX: 0, pageY: 0 } }
          : { backendNodeId: 1 },
  };
  const read = {
    items,
    covers: () => true,
    where: (id: number) => items.get(id),
    named: () => [],
    lines: [],
  };
  const ctx = {
    signal: new AbortController().signal,
    allows: () => true,
    ask: async (what: string) => {
      asked.push(what);
      return true;
    },
  };
  const view = { tab, page: read, lines: [], read: async () => {} };
  const guard = { check() {}, console() {} };
  type Made = ConstructorParameters<typeof PageActs>;
  const acts = new PageActs(
    view as unknown as Made[0],
    'chrome',
    guard as unknown as Made[2],
    ctx as unknown as Made[3],
    async () => {},
  );
  const asks = async (act: unknown) => {
    asked.length = 0;
    await acts.one(act as Parameters<PageActs['one']>[0]);
    return asked.length;
  };
  return asks;
}

test('이름이 없는 단추와 긴 이름에 든 보내기도 묻는다', async () => {
  const asks = page(
    item(1, ''),
    item(2, 'Send'),
    item(3, 'Send this message to everyone in the channel now'),
    item(4, '자세히'),
  );
  assert.equal(await asks({ kind: 'press', at: 1 }), 1);
  assert.equal(await asks({ kind: 'press', at: 2 }), 1);
  assert.equal(await asks({ kind: 'press', at: 3 }), 1);
  assert.equal(await asks({ kind: 'press', at: 4 }), 0);
});

test('쓴 글에 Enter: 찾는 칸이면 그냥, 대화 칸이면 모델이 찾기라고 해도 묻는다', async () => {
  const chat = page(item(1, 'Message #general', { kind: 'text', button: false }));
  await chat({ kind: 'fill', at: 1, text: '내일 뵐게요' });
  assert.equal(await chat({ kind: 'key', key: 'Enter', why: 'search' }), 1);
  const find = page(item(1, '찾기', { kind: 'text', button: false, search: true }));
  await find({ kind: 'fill', at: 1, text: '회의록' });
  assert.equal(await find({ kind: 'key', key: 'Enter', why: 'search' }), 0);
});
