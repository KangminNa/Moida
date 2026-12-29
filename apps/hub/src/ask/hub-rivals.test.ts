import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { type EnginesView, HubRivals, type RivalsView } from './hub-rivals';

// 후보 견주기 (docs/허브.md 5t장)

type Args = Record<string, unknown>;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const item = (id: string, status: string, more: Args = {}) => ({
  task_id: id,
  name: id,
  status,
  copy: `copy-${id}`,
  merge: null,
  ...more,
});

function make(first: Args[]) {
  const w = {
    calls: [] as { tool: string; args: object }[],
    turn: { turn: 1, version: 1, open: true, decided: false, picked: null, items: first } as Args,
    pick: async (): Promise<PushReply> => ({ value: {} }),
    read: null as (() => Promise<PushReply>) | null,
    views: [] as RivalsView[],
    engines: [] as EnginesView[],
    changed: [] as string[],
    wake: () => {},
  };
  const rivals = new HubRivals(
    {
      call: async (tool, args) => {
        w.calls.push({ tool, args });
        if (tool === 'pick_rival') return w.pick();
        return w.read ? w.read() : { value: { engines: [], rivals: structuredClone(w.turn) } };
      },
    },
    () => true,
    {
      changed: async (copy) => {
        w.changed.push(copy);
        return { files: 1, plus: 3, minus: 1 };
      },
      after: (id) => (id === 'a' ? { path: '/', image: 'aaa', sizes: [] } : null),
    },
    { engines: (v) => w.engines.push(v), rivals: (v) => w.views.push(v) },
    () =>
      new Promise((done) => {
        w.wake = done;
      }),
  );
  const last = () => w.views.at(-1) as RivalsView;
  const reads = () => w.calls.filter((c) => c.tool === 'chat_rivals').length;
  return { w, rivals, last, reads };
}

test('끝난 후보에만 바뀐 줄과 사진을 더하고, 한 번 본 것은 다시 읽지 않는다', async () => {
  const { w, rivals, last } = make([item('a', 'done'), item('b', 'running')]);
  rivals.look('chat');
  await settle();
  const [a, b] = last().turn?.items ?? [];
  assert.deepEqual([a?.change?.plus, a?.screen?.image], [3, 'aaa']);
  assert.deepEqual([b?.change, b?.screen], [null, null]);
  const shown = w.views.length;
  w.wake();
  await settle();
  assert.deepEqual(w.changed, ['copy-a']);
  assert.equal(w.views.length, shown, '같으면 화면에 다시 보내지 않는다');
});

test('골라서 합칠 때까지 보고 멈춘다', async () => {
  const { w, rivals, last, reads } = make([item('a', 'done'), item('b', 'done')]);
  rivals.look('chat');
  await settle();
  w.pick = async () => {
    const items = [
      item('a', 'done', { merge: 'waiting' }),
      item('b', 'done', { merge: 'closing', copy: null }),
    ];
    w.turn = { ...w.turn, version: 2, decided: true, picked: 'a', items };
    return { value: {} };
  };
  await rivals.pick({ do: 'pick', chatId: 'chat', turn: 1, version: 1, taskId: 'a' });
  assert.deepEqual(w.calls.find((c) => c.tool === 'pick_rival')?.args, {
    chat_id: 'chat',
    turn: 1,
    version: 1,
    task_id: 'a',
  });
  await settle();
  assert.deepEqual([last().busy, last().turn?.picked], [false, 'a']);
  assert.equal(last().turn?.items[1]?.change?.plus, 3, '치운 사본의 줄 수도 남는다');
  w.turn = {
    ...w.turn,
    items: [item('a', 'done', { merge: 'merged' }), item('b', 'done', { merge: 'passed' })],
  };
  w.wake();
  await settle();
  assert.equal(last().turn?.items[0]?.merge, 'merged');
  const before = reads();
  w.wake();
  await settle();
  assert.equal(reads(), before);
});

test('두 번 누르면 한 번만 보내고, 거절되면 까닭과 새 상태를 보인다', async () => {
  const { w, rivals, last } = make([item('a', 'done'), item('b', 'done')]);
  rivals.look('chat');
  await settle();
  w.pick = async () => {
    w.turn = { ...w.turn, version: 2 };
    return {
      refused: { code: 'version_conflict', message: '다른 곳에서 바뀌었어요' },
    } as PushReply;
  };
  const press = { do: 'pick', chatId: 'chat', turn: 1, version: 1, taskId: null } as const;
  await Promise.all([rivals.pick(press), rivals.pick(press)]);
  const sent = w.calls.filter((c) => c.tool === 'pick_rival');
  assert.deepEqual(
    sent.map((c) => c.args),
    [{ chat_id: 'chat', turn: 1, version: 1, none: true }],
  );
  assert.equal(last().error, '그사이 바뀌었어요. 다시 보고 골라 주세요');
  assert.deepEqual([last().busy, last().turn?.version], [false, 2]);
  await rivals.pick({ ...press, chatId: '다른 대화' });
  assert.equal(w.calls.filter((c) => c.tool === 'pick_rival').length, 1);
});

test('다른 작업을 열면 늦게 온 답은 버리고, 숨기면 묻지 않는다', async () => {
  const { w, rivals, last, reads } = make([item('a', 'running'), item('b', 'running')]);
  let answer = (_: PushReply) => {};
  w.read = () =>
    new Promise((done) => {
      answer = done;
    });
  rivals.look('chat');
  rivals.look(null);
  answer({ value: { rivals: w.turn } });
  await settle();
  assert.deepEqual([last().chatId, last().turn], [null, null]);
  w.read = null;
  rivals.watch(false);
  const before = reads();
  rivals.look('chat');
  await settle();
  assert.equal(reads(), before);
  rivals.watch(true);
  await settle();
  assert.equal(last().turn?.items.length, 2);
});

test('옛 서버면 새 버전이 필요하다고, 끊겼으면 다시 누르라고 알린다', async () => {
  const { w, rivals } = make([]);
  w.read = async () => ({
    refused: { code: 'forbidden', message: '도구가 없어요', scope: 'tool' },
  });
  await rivals.engines();
  w.read = async () => {
    throw new Error('ECONNREFUSED');
  };
  await rivals.engines();
  assert.deepEqual(
    w.engines.map((e) => [e.items, e.why]),
    [
      [null, '서버를 새 버전으로 올리면 쓸 수 있어요'],
      [null, '서버에 닿지 않아요. 잠시 뒤 다시 눌러 주세요'],
    ],
  );
});
