import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { AppBridge } from '../app-bridge';
import { HandError } from '../hands';
import { AsideDesk } from './desk-aside';

// 누르기 전에 우리 창이 비킨다 (V2). 비켰다는 답이 없으면 누르지 않는다
function make(answers: boolean[]) {
  const log: string[] = [];
  const desk = new AsideDesk(
    {
      call: async (op: string) => {
        log.push(op);
        return op;
      },
      close: () => {},
    },
    async (on) => {
      log.push(on ? 'aside' : 'back');
      return on ? (answers.shift() ?? true) : true;
    },
  );
  return { log, desk };
}

test('손대는 부름만 비키고, 잇달아 누르면 한 번만 돌아온다', async () => {
  const { log, desk } = make([]);
  await desk.call('tree');
  await desk.call('act');
  await desk.call('point');
  assert.deepEqual(log, ['tree', 'aside', 'act', 'aside', 'point']);
  await wait(AsideDesk.HOLD_MS + 60);
  assert.deepEqual(log.slice(5), ['back']);
});

test('답이 없으면 한 번 더 묻고, 그래도 없으면 누르지 않는다', async () => {
  const slow = make([false, true]);
  await slow.desk.call('act');
  assert.deepEqual(slow.log, ['aside', 'aside', 'act']);
  const none = make([false, false]);
  await assert.rejects(
    none.desk.call('act'),
    (e) => e instanceof HandError && e.code === 'timeout',
  );
  assert.ok(!none.log.includes('act'));
});

test('껍데기의 asideDone을 기다린다. 껍데기가 없으면(개발 화면) 바로 간다', async () => {
  const bridge = new AppBridge();
  assert.equal(await bridge.aside(true, 10), true);
  const input = new PassThrough();
  const output = new PassThrough();
  const sent: string[] = [];
  output.on('data', (d) => sent.push(...String(d).split('\n').filter(Boolean)));
  bridge.stdio(input, output, {} as never);
  const done = bridge.aside(true, 1_000);
  await wait(5);
  const ask = sent.map((l) => JSON.parse(l)).find((m) => m.type === 'aside');
  assert.equal(ask.on, true);
  input.write(`${JSON.stringify({ type: 'asideDone', id: ask.id })}\n`);
  assert.equal(await done, true);
  assert.equal(await bridge.aside(true, 10), false);
});
