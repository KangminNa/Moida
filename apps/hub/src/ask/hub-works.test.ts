import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { HubWorks, type WorksView } from './hub-works';
import { readLive } from './live-line';

const row = (chat_id: string, more: object): Record<string, unknown> => ({
  chat_id,
  title: chat_id,
  state: 'working',
  ask: null,
  asked_from: null,
  progress: null,
  updated_at: '2026-12-26T01:00:00.000Z',
  ...more,
});
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function worksWith(
  board: Record<string, unknown>[],
  stop: PushReply = { value: { stopped: true } },
) {
  const calls: { tool: string; args: Record<string, unknown> }[] = [];
  const inLine: string[] = [];
  let seen: WorksView = { items: [], loaded: false, error: null };
  const works = new HubWorks(
    {
      call: async (tool: string, args: Record<string, unknown>): Promise<PushReply> => {
        calls.push({ tool, args });
        if (tool === 'stop_agent') return stop;
        // 두 번째부터는 소식이 없어 기다린다
        if (args.after !== undefined) return new Promise(() => {});
        return { value: { news: [], cursor: 7, board } };
      },
    },
    () => true,
    (view) => {
      seen = view;
    },
    () => inLine,
    async () => {},
  );
  return { works, calls, inLine, last: () => seen };
}

test('탭이 보이는 동안만 묻고, 맡긴 곳 · 상태 · 진행 · 지금 하는 일을 싣는다', async () => {
  const { works, calls, last } = worksWith([
    row('a', { asked_from: 'app', progress: { done: 3, total: 4 } }),
    row('b', { asked_from: 'claude_code', state: 'waiting_approval' }),
    row('c', { state: 'done', ask: '어느 시안으로 할까요?' }),
    row('d', { asked_from: 'cursor', state: 'done' }),
  ]);
  assert.equal(calls.length, 0);
  works.watch(true);
  works.watch(true);
  await settle();
  assert.deepEqual(
    calls.map((c) => [c.args.after, c.args.wait_seconds]),
    [
      [undefined, 0],
      [7, 10],
    ],
  );
  const line = readLive('{"taskId":"t","chatId":"a","doing":"표 만드는 중","state":"work"}');
  assert.ok(line);
  works.heard(line);
  assert.deepEqual(
    last().items.map((i) => [i.from, i.state, i.progress?.done ?? null, i.doing]),
    [
      ['app', 'working', 3, '표 만드는 중'],
      ['claude_code', 'approval', null, ''],
      ['web', 'asking', null, ''],
      ['web', 'done', null, ''],
    ],
  );
});

test('멈추기는 그 대화 하나만. 서버가 받지 않으면 까닭을 보인다', async () => {
  const ok = worksWith([row('a', { state: 'failed' })]);
  await ok.works.stop('a');
  assert.deepEqual(ok.calls[0], { tool: 'stop_agent', args: { chat_id: 'a' } });
  assert.equal(ok.last().items[0]?.state, 'failed');

  const no = worksWith([], { refused: { message: '대화를 찾을 수 없어요' } } as PushReply);
  await no.works.stop('a');
  assert.equal(no.last().error, '대화를 찾을 수 없어요');
});

test('모양이 틀린 live 줄은 버린다', () => {
  for (const bad of ['{', 'null', '[]', '{"title":"x"}']) assert.equal(readLive(bad), null);
});

test('코드 · 데스크톱으로 나누고, 화면 차례를 기다리는 일을 알린다 (5d-2)', async () => {
  const place = { dir: '/src/app', copy: '/w/a', branch: 'moida/1229-aaaa' };
  const { works, inLine, last } = worksWith([
    row('code', { kind: 'code', place }),
    row('desk', { kind: 'desktop' }),
    row('folder', { place: { dir: '/src/app', copy: null, branch: null } }),
    row('old', {}),
  ]);
  works.watch(true);
  await settle();
  const seen = () => last().items.map((i) => [i.kind, i.place?.copy ?? null, i.queued]);
  assert.deepEqual(seen(), [
    ['code', '/w/a', true],
    ['desktop', null, true],
    ['code', null, true],
    ['desktop', null, true],
  ]);
  for (const id of ['code', 'desk']) {
    const line = readLive(`{"taskId":"${id}","chatId":"${id}","doing":"보는 중","state":"work"}`);
    assert.ok(line);
    works.heard(line);
  }
  assert.deepEqual(
    last().items.map((i) => i.queued),
    [false, false, true, true],
  );
  inLine.push('desk');
  const again = readLive('{"taskId":"code","chatId":"code","doing":"고치는 중","state":"work"}');
  assert.ok(again);
  works.heard(again);
  assert.deepEqual(
    last().items.map((i) => i.queued),
    [false, true, true, true],
  );
});

test('차례가 끝날 때까지 기다리기: 검토하는 동안은 끝이 아니고, 서버가 거절하면 그만둔다', async () => {
  const turns: PushReply[] = [
    { value: { board: [row('a', { state: 'working' })], cursor: 3 } },
    { value: { board: [row('a', { state: 'waiting_approval' })], cursor: 4 } },
    { value: { board: [row('b', { state: 'done' }), row('a', { state: 'done' })], cursor: 5 } },
  ];
  const asked: unknown[] = [];
  let naps = 0;
  const works = new HubWorks(
    {
      call: async (_tool: string, args: Record<string, unknown>): Promise<PushReply> => {
        asked.push([args.chat_id, args.after, args.wait_seconds]);
        if (asked.length === 1) throw new Error('끊김');
        return turns.shift() ?? { refused: { code: 'not_found', message: '없는 대화예요' } };
      },
    },
    () => true,
    () => {},
    () => [],
    async () => {
      naps++;
    },
  );
  assert.equal((await works.settled('a'))?.state, 'done');
  assert.deepEqual(asked, [
    ['a', undefined, 0],
    ['a', undefined, 0],
    ['a', 3, 10],
    ['a', 4, 10],
  ]);
  assert.equal(naps, 1);
  assert.equal(await works.settled('a'), null);
  assert.equal(await works.one('a'), null);
});
