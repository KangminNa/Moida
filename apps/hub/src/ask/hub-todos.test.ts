import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { HubTodos, type TodosView } from './hub-todos';

const row = (card_id: string, more: object = {}): Record<string, unknown> => ({
  card_id,
  title: `${card_id} 고치기`,
  detail: '고친다',
  sources: [{ who: '김서연', title: '쿠폰 문의' }],
  places: [{ path: 'src/a.ts', line: 3 }, { path: 'src/b.ts' }],
  notes: ['월요일까지'],
  folder: '/code/shop',
  stage: 'ready',
  chat_id: null,
  version: 1,
  ...more,
});
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function todosWith(cards: Record<string, unknown>[], press?: () => Promise<PushReply>) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const views: TodosView[] = [];
  const todos = new HubTodos(
    {
      call: async (tool: string, args: Record<string, unknown>): Promise<PushReply> => {
        if (tool === 'todo_cards') return { value: { cards } };
        calls.push({ tool, args });
        return press ? press() : { value: { card_id: args.card_id, version: 2, chat_id: 'c' } };
      },
    },
    () => true,
    async (folder) => (folder === '/code/shop' ? true : folder === '/문서' ? false : null),
    (view) => views.push(view),
    () => new Promise(() => {}),
  );
  const last = () => views.at(-1) as TodosView;
  return { todos, calls, last };
}
const refused = (message: string) => async () => ({ refused: { message } }) as PushReply;

test('탭을 열면 카드와 일할 곳을 읽는다. 모르는 모양은 버린다', async () => {
  const { todos, last } = todosWith([
    row('a'),
    row('b', { folder: '/문서' }),
    row('c', { folder: '/막힌 곳' }),
    row('d', { folder: null }),
    row('e', { stage: 'check', chat_id: 'c1' }),
    row('f', { stage: '새 상태' }),
    { title: 'id 없음' },
  ]);
  todos.watch(true);
  await settle();
  assert.deepEqual(
    last().items.map((i) => [i.id, i.copy, i.stage, i.chatId]),
    [
      ['a', true, 'ready', null],
      ['b', false, 'ready', null],
      ['c', null, 'ready', null],
      ['d', null, 'ready', null],
      ['e', null, 'check', 'c1'],
    ],
  );
  const [a] = last().items;
  assert.deepEqual(a?.sources, ['김서연 · 쿠폰 문의']);
  assert.deepEqual(a?.places, ['src/a.ts:3', 'src/b.ts']);
  assert.deepEqual(a?.notes, ['월요일까지']);
});

test('시작: 저장소면 사본에서, 아니면 그 폴더에서, 폴더가 없으면 비워서', async () => {
  const { todos, calls } = todosWith([row('a'), row('d', { folder: null })]);
  todos.watch(true);
  await settle();
  await todos.press({ do: 'start', id: 'a', version: 1, folder: null });
  await todos.press({ do: 'start', id: 'd', version: 1, folder: '/문서' });
  await todos.press({ do: 'start', id: 'd', version: 1, folder: null });
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      { card_id: 'a', version: 1, folder: '/code/shop', copy: true },
      { card_id: 'd', version: 1, folder: '/문서', copy: false },
      { card_id: 'd', version: 1 },
    ],
  );
});

test('볼 수 없는 폴더면 원본에서 시작하지 않고 까닭을 보인다', async () => {
  const { todos, calls, last } = todosWith([row('d', { folder: null })]);
  todos.watch(true);
  await settle();
  await todos.press({ do: 'start', id: 'd', version: 1, folder: '/막힌 곳' });
  assert.equal(calls.length, 0);
  assert.match(last().error ?? '', /볼 수 없는 폴더/);
  assert.equal(last().busy, null);
});

test('보내는 동안 다시 누른 것은 버린다', async () => {
  let done = (_: PushReply) => {};
  const slow = () => new Promise<PushReply>((r) => (done = r));
  const { todos, calls, last } = todosWith([row('a')], slow);
  todos.watch(true);
  await settle();
  const first = todos.press({ do: 'start', id: 'a', version: 1, folder: null });
  await settle();
  assert.equal(last().busy, 'a');
  await todos.press({ do: 'start', id: 'a', version: 1, folder: null });
  done({ value: { version: 2 } });
  await first;
  assert.equal(calls.length, 1);
  assert.equal(last().busy, null);
});

test('안 함은 되돌릴 카드를 남기고, 서버가 받지 않으면 그 까닭을 보인다', async () => {
  const { todos, calls, last } = todosWith([row('a')]);
  todos.watch(true);
  await settle();
  await todos.press({ do: 'drop', id: 'a', version: 1 });
  assert.deepEqual(last().dropped, { id: 'a', version: 2, title: 'a 고치기' });
  await todos.press({ do: 'reopen', id: 'a', version: 2 });
  assert.equal(last().dropped, null);
  assert.deepEqual(
    calls.map((c) => c.args.action),
    ['drop', 'reopen'],
  );

  const no = todosWith([row('a')], refused('그사이 바뀐 카드예요'));
  no.todos.watch(true);
  await settle();
  await no.todos.press({ do: 'drop', id: 'a', version: 1 });
  assert.equal(no.last().error, '그사이 바뀐 카드예요');
  assert.equal(no.last().dropped, null);
});

test('로그아웃하면 비우고, 보내던 것의 답이 늦게 와도 다시 채우지 않는다', async () => {
  let done = (_: PushReply) => {};
  const { todos, last } = todosWith([row('a')], () => new Promise((r) => (done = r)));
  todos.watch(true);
  await settle();
  const press = todos.press({ do: 'drop', id: 'a', version: 1 });
  await settle();
  todos.clear();
  done({ value: { version: 2 } });
  await press;
  await settle();
  assert.deepEqual(last(), { items: [], busy: null, dropped: null, error: null });
});
