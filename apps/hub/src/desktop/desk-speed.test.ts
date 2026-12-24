import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VerbContext } from '../hands';
import { type DeskMark, MarkLinger } from './desk-aim';
import type { DeskClient } from './desk-client';
import { EarlyEyes, type Eyes } from './desk-eyes';
import { DeskOverview } from './desk-overview';
import { DeskSight } from './desk-sight';

// 기다리는 시간의 한도: 찍기가 느린 컴퓨터 · 늘 움직이는 화면에서도 일이 늘어지지 않는다

/** 찍을 때마다 took만큼 시간이 가고 cells칸이 바뀌는 화면 */
function moving(took: number, cells: number) {
  const calls: string[] = [];
  let clock = 0;
  let level = 0;
  const desk: DeskClient = {
    call: async (op) => {
      calls.push(op);
      if (op === 'windows') return { windows: [] };
      clock += took;
      if (op === 'screen') return { image: 's' };
      level = (level + 40) % 240;
      return {
        gray: Buffer.alloc(96 * 60)
          .fill(level, 0, cells)
          .toString('base64'),
      };
    },
    close: () => {},
  };
  const wait = async (ms: number) => {
    clock += ms;
  };
  const sight = new DeskSight(desk, new DeskOverview(desk), wait, () => clock);
  const ctx = {
    signal: new AbortController().signal,
    allows: () => true,
  } as unknown as VerbContext;
  return { sight, ctx, calls, clock: () => clock };
}

test('멈추기를 기다리는 한도는 찍는 시간까지 센다', async () => {
  const s = moving(300, 5760);
  await s.sight.settled(1, s.ctx);
  assert.ok(s.clock() < 2500, `${s.clock()}ms`);
});

test('화면의 1%보다 작게 도는 그림은 0.8초만 기다린다', async () => {
  const s = moving(10, 40);
  await s.sight.settled(1, s.ctx);
  assert.ok(s.clock() >= 800 && s.clock() < 1000, `${s.clock()}ms`);
});

test('답이 오면 장면 사진을 찍지 않고 화면이 그대로인지만 본다', async () => {
  const s = moving(10, 5760);
  await s.sight.settled(1, s.ctx);
  s.calls.length = 0;
  const { answer, gray } = await s.sight.during(Promise.resolve('답'), 1, s.ctx);
  assert.equal(answer, '답');
  assert.ok(gray);
  assert.deepEqual(s.calls, ['thumb']);
});

test('첫 모델은 미리 띄운 것을 한 번 쓰고, 쓰지 못하면 끈다', () => {
  const log: string[] = [];
  const eyes: Eyes = {
    ready: true,
    models: ['fast', 'better'],
    open: (model) => {
      log.push(`open ${model}`);
      return { look: async () => null, close: () => log.push(`close ${model}`) };
    },
  };
  const early = new EarlyEyes(eyes);
  early.open('fast');
  early.open('better');
  early.close();
  assert.deepEqual(log, ['open fast', 'open better']);
  new EarlyEyes(eyes).close();
  assert.deepEqual(log.slice(2), ['open fast', 'close fast']);
});

test('표시는 끄기만 늦추고, 다음 표시가 오면 늦춘 끄기를 거둔다', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const shown: (string | null)[] = [];
  const marks = new MarkLinger((m: DeskMark) => shown.push(m?.label ?? null));
  const at = (label: string) => ({ box: { x: 0, y: 0, w: 1, h: 1, unit: 'px' as const }, label });
  marks.mark(at('1'));
  marks.mark(null);
  t.mock.timers.tick(100);
  marks.mark(at('2'));
  t.mock.timers.tick(1000);
  assert.deepEqual(shown, ['1', '2']);
  marks.mark(null);
  t.mock.timers.tick(400);
  assert.deepEqual(shown, ['1', '2', null]);
});
