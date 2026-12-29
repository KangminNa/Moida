import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeskStage, type StageAt } from './desk-stage';

const LEFT = { x: 0, y: 0, w: 800, h: 600 };
const SECOND = { x: 1920, y: 40, w: 900, h: 700 };

function setup() {
  const seen: StageAt[] = [];
  const on = { behind: false, now: 0, calls: 0, gate: Promise.resolve() };
  const windows = [
    { window: '1', app: 'notepad', title: 'a', rect: LEFT },
    { window: '2', app: 'chrome', title: 'b', rect: SECOND },
  ];
  const desk = {
    call: async () => {
      on.calls += 1;
      const now = structuredClone(windows);
      await on.gate;
      return { windows: now };
    },
  };
  const stage = new DeskStage(
    desk,
    () => on.behind,
    () => on.now,
  );
  stage.told = (at) => seen.push(at);
  const at = (window: string) => stage.at({ window, app: '', title: '' });
  const rest = () => new Promise((r) => setImmediate(r));
  return { stage, seen, on, windows, at, rest };
}

test('다루는 창의 자리와 뒤에서 하는지를 알리고, 끝나면 지운다', async () => {
  const { stage, seen, on, at, rest } = setup();
  at('2');
  await rest();
  on.behind = true;
  at('2');
  await rest();
  stage.clear();
  assert.deepEqual(seen, [{ box: SECOND, behind: false }, { box: SECOND, behind: true }, null]);
});

test('같은 창은 2초에 한 번만 다시 본다', async () => {
  const { seen, on, windows, at, rest } = setup();
  at('1');
  at('1');
  await rest();
  assert.equal(on.calls, 1);
  if (windows[0]) windows[0].rect = SECOND;
  on.now = 2_000;
  at('1');
  await rest();
  assert.deepEqual(
    seen.map((s) => s?.box),
    [LEFT, SECOND],
  );
});

test('늦게 온 자리는 버린다: 다른 창으로 갔거나 일이 끝났을 때', async () => {
  const { stage, seen, on, at, rest } = setup();
  let open = () => {};
  on.gate = new Promise((r) => {
    open = r;
  });
  at('1');
  at('2');
  open();
  await rest();
  assert.deepEqual(seen, [{ box: SECOND, behind: false }]);
  on.now = 5_000;
  at('1');
  stage.clear();
  await rest();
  assert.equal(seen.at(-1), null);
});

test('알릴 곳이 없으면 창 목록을 읽지 않고, 모르는 창이면 알리지 않는다', async () => {
  const { stage, seen, on, at, rest } = setup();
  at('9');
  await rest();
  stage.told = null;
  at('1');
  await rest();
  assert.equal(on.calls, 1);
  assert.deepEqual(seen, []);
});
