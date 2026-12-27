import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError } from '../hands';
import type { Json } from '../site/site-call';
import { keyable, rowsOf } from './flow-rows';
import { type Batch, type FlowSaved, SiteFlow, type Turned } from './site-flow';

// 새것 가리기 (docs/허브.md 8p장): 정한 시각과 사이트로. 빠뜨림 · 두 번 알림이 없는지는 무작위로 만든 하루들로 본다

const MIN = 60_000;
const signal = new AbortController().signal;

const START: FlowSaved = {
  id: 'f1',
  taskId: 't1',
  site: 'intra.test',
  name: '쪽지',
  api: '쪽지 목록',
  args: {},
  key: 'items[].id',
  minutes: 5,
  instruction: '읽고 정리',
  on: true,
  ended: null,
  seen: [],
  batch: null,
  next: null,
  told: [],
};

/** 사이트 · 서버 · 시각을 손에 쥔 앱 하나 */
function world(items: Json[] = [], minutes = 5) {
  const w = {
    now: 0,
    items,
    /** 부를 때 던질 오류 */
    broken: null as HandError | null,
    rest: null as 'paused' | null,
    asks: 0,
    told: [] as Batch[],
    file: JSON.stringify({ ...START, minutes }),
    ids: 0,
    flow: null as unknown as SiteFlow,
    /** 앱을 껐다 켠다: 파일에 적힌 것만 남는다 */
    restart() {
      w.flow = new SiteFlow(JSON.parse(w.file) as FlowSaved, {
        ask: async () => {
          w.asks += 1;
          if (w.broken) throw w.broken;
          return { items: w.items } as Json;
        },
        rest: () => w.rest,
        newId: () => `b${++w.ids}`,
        tell: (_, batch) => w.told.push(batch) > 0,
        keep: () => {
          w.file = JSON.stringify(w.flow.saved);
        },
        changed: () => {},
        now: () => w.now,
      });
    },
    async pass(ms: number, step = 15_000) {
      for (const end = w.now + ms; w.now < end; ) {
        w.now += step;
        await w.flow.tick(signal);
      }
    },
  };
  w.restart();
  w.flow.baseline(rowsOf({ items } as Json, START.key) ?? []);
  return w;
}

const note = (id: number) => ({ id, title: `쪽지 ${id}` });

test('새것이 없으면 알리지 않는다. 순서가 바뀌거나 지워져도 마찬가지다', async () => {
  const w = world([1, 2, 3].map(note));
  await w.pass(30 * MIN);
  w.items = [3, 1].map(note);
  await w.pass(30 * MIN);
  w.items = [2, 1, 3].map(note);
  await w.pass(30 * MIN);
  assert.equal(w.told.length, 0);
  assert.equal(w.asks, 18, '5분마다 한 번');
});

test('2분 모아 한 번에 알리고, 답을 받을 때까지 같은 묶음을 다시 알린다', async () => {
  const w = world([1].map(note));
  w.items = [2, 1].map(note);
  await w.pass(5 * MIN);
  w.items = [3, 2, 1].map(note);
  await w.pass(2 * MIN);
  assert.equal(w.told.length, 1);
  assert.equal(w.told[0]?.marks.length, 2, '모으는 사이 온 것도 함께');
  w.items = [4, 3, 2, 1].map(note);
  await w.pass(10 * MIN);
  assert.ok(w.told.length > 5);
  assert.equal(new Set(w.told.map((b) => `${b.id}:${b.marks.length}`)).size, 1, '묶음은 그대로');
  w.flow.turned('b1', 'working');
  assert.deepEqual((await w.flow.read('b1', signal))?.rows, [2, 3].map(note));
  await w.pass(3 * MIN);
  assert.equal(w.told.at(-1)?.id, 'b2');
  assert.equal(await w.flow.read('없는 것', signal), null);
});

test('앱이 다시 켜진 뒤에도 그 묶음을 읽는다. 지워진 것은 몇 개인지만', async () => {
  const w = world([1].map(note));
  w.items = [3, 2, 1].map(note);
  await w.pass(8 * MIN);
  w.flow.turned('b1', 'working');
  assert.equal(w.file.includes('쪽지 3'), false, '파일에 글은 없다');
  w.restart();
  w.items = [3, 1].map(note);
  assert.deepEqual(await w.flow.read('b1', signal), { rows: [note(3)], gone: 1 });
});

test('쉬는 까닭과 끝난 까닭', async () => {
  const w = world([1].map(note));
  const states: (string | null)[] = [];
  for (const code of ['login_needed', 'not_found', 'timeout', 'no_hand'] as const) {
    w.broken = new HandError(code, '');
    await w.pass(6 * MIN);
    states.push(`${w.flow.state} ${w.flow.reason}`);
  }
  assert.deepEqual(states, ['paused login', 'paused tab', 'paused slow', 'paused chrome']);
  w.broken = null;
  w.items = [2, 1].map(note);
  await w.pass(33 * MIN);
  assert.equal(w.flow.state, 'watching');
  assert.equal(w.told[0]?.marks.length, 1, '쉬는 동안 온 것도 알린다');
  w.flow.turned('b1', 'working');

  w.broken = new HandError('stale_target', '');
  await w.pass(5 * MIN);
  assert.equal(w.flow.state, 'watching', '한 번은 넘어간다');
  await w.pass(3 * MIN);
  assert.equal(`${w.flow.state} ${w.flow.reason}`, 'stopped changed');
  const { asks } = w;
  await w.pass(30 * MIN);
  assert.equal(w.asks, asks, '끝난 뒤로는 부르지 않는다');
  w.broken = null;
  w.items = [3, 2, 1].map(note);
  w.flow.turn(true);
  await w.pass(3 * MIN);
  assert.equal(w.told.at(-1)?.id, 'b2', '다시 켜면 이어 간다');
  w.flow.turned('b2', 'gone');
  assert.equal(w.flow.state, 'off');

  const p = world([1].map(note));
  p.rest = 'paused';
  p.items = [2, 1].map(note);
  await p.pass(60 * MIN);
  assert.equal(p.asks, 0);
  assert.equal(p.told.length, 0);
});

test('아는 것이 하나도 없는 목록이 오면 놓친 것이 있을 수 있다고 적는다', async () => {
  const w = world([1, 2].map(note));
  w.items = [9, 8].map(note);
  await w.pass(8 * MIN);
  assert.equal(w.told[0]?.missed, true);
});

test('무작위로 만든 하루 300번: 빠뜨림 0, 두 번 알림 0', async () => {
  for (let seed = 1; seed <= 300; seed++) {
    let x = seed * 7919;
    const rand = () => {
      x = (x * 1103515245 + 12345) % 2147483648;
      return x / 2147483648;
    };
    const w = world([1, 2, 3].map(note), seed % 2 ? 1 : 5);
    let id = 3;
    /** 서버: 연 묶음 → 그 번호들 */
    const opened = new Map<string, readonly string[]>();
    let heard = 0;
    const serve = () => {
      for (; heard < w.told.length; heard++) {
        const b = w.told[heard] as Batch;
        // 보낸 것이 가는 길에 사라졌다
        if (rand() < 0.4) continue;
        let state: Turned = 'working';
        if (!opened.has(b.id)) {
          if (rand() < 0.4) state = rand() < 0.5 ? 'busy' : 'limit';
          else opened.set(b.id, b.marks);
        }
        // 답이 오는 길에 사라졌다
        if (rand() >= 0.4) w.flow.turned(b.id, state);
      }
    };
    for (let step = 0; step < 24 * 60; step++) {
      const r = rand();
      if (r < 0.06) w.items = [note(++id), ...w.items];
      else if (r < 0.07) w.items = [...w.items].sort(() => rand() - 0.5);
      else if (r < 0.08)
        w.items = w.items.filter((i) => (i as { id: number }).id <= 3 || rand() < 0.9);
      else if (r < 0.12) w.restart();
      else if (r < 0.122) w.now += 8 * 60 * MIN;
      else if (r < 0.13) w.broken = w.broken ? null : new HandError('login_needed', '');
      await w.pass(MIN, 30_000);
      serve();
    }
    w.broken = null;
    for (let i = 0; i < 120; i++) {
      await w.pass(MIN, 30_000);
      serve();
    }
    const got = [...opened.values()].flat();
    assert.equal(new Set(got).size, got.length, `두 번 알림 (${seed})`);
    // 마지막까지 목록에 남은 것은 모두 알렸다
    const left = rowsOf(
      { items: w.items.filter((i) => (i as { id: number }).id > 3) } as Json,
      START.key,
    );
    for (const r of left ?? []) assert.ok(got.includes(r.mark), `빠뜨림 (${seed})`);
  }
});

test('번호로 쓸 수 있는 칸', () => {
  assert.equal(keyable({ at: 'data.items[].id', type: 'number' }), true);
  assert.equal(keyable({ at: 'items[]', type: 'text' }), false);
  assert.equal(keyable({ at: 'total', type: 'number' }), false);
  assert.equal(keyable({ at: 'a[].b[].id', type: 'text' }), false);
  assert.equal(rowsOf({ items: [{ id: null }] }, 'items[].id'), null);
  assert.deepEqual(rowsOf({ items: null }, 'items[].id'), []);
});
