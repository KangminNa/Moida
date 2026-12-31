import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ChromeDoor } from './chrome-door';
import type { ChromeHelp, SettingEnd } from './chrome-help';
import { ChromeLink, type LinkState } from './chrome-link';

// 스위치와 연결 (docs/허브.md 8n장): 기본은 꺼짐, 허용하지 않으면 다시 묻지 않는다

const temp = () => mkdtempSync(join(tmpdir(), 'chrome-link-'));

/** 붙으려는 것을 거절하거나, 답하지 않고 기다리게 하는 자리 */
async function listen(refuse: boolean): Promise<{ server: Server; port: number; close(): void }> {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    if (refuse) socket.once('data', () => socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  assert.ok(at && typeof at === 'object');
  const close = () => {
    for (const s of sockets) s.destroy();
    server.close();
  };
  return { server, port: at.port, close };
}

function link(address: () => string | null, help: ChromeHelp | null = null) {
  const states: LinkState[] = [];
  const file = join(temp(), 'page.json');
  const make = () =>
    new ChromeLink(
      file,
      { address: async () => address() },
      (v) => states.push(v.state),
      undefined,
      help,
    );
  return { one: make(), make, states };
}

test('처음에는 꺼져 있고 묻지 않는다. 켠 것은 다음에도 남는다', async () => {
  const { one, make, states } = link(() => null);
  assert.deepEqual(one.view(), { on: false, state: 'off' });
  assert.equal(one.willing, false);
  assert.equal(await one.connect(100, true), null);
  await one.set(true);
  assert.deepEqual(states, ['idle', 'setup']);
  assert.equal(make().view().on, true);
  await one.set(false);
  assert.equal(make().view().on, false);
});

test('켜기는 이 컴퓨터에서 한 번만 권하고, 한 번이라도 켰던 사람에게는 권하지 않는다', async () => {
  const { one, make } = link(() => null);
  one.offer('chat-1');
  one.offer('chat-2');
  assert.deepEqual(one.view(), { on: false, state: 'off', offer: 'chat-1' });
  const next = make();
  next.offer('chat-3');
  assert.deepEqual(next.view(), { on: false, state: 'off' });
  await one.set(true);
  assert.equal(one.view().offer, 'chat-1');
  const used = link(() => null);
  await used.one.set(true);
  await used.one.set(false);
  used.one.offer('chat-1');
  assert.equal(used.one.view().offer, undefined);
});

test('거절하거나 시간이 지나면 다시 켤 때까지 스스로 묻지 않는다', async () => {
  for (const refuse of [true, false]) {
    const door = await listen(refuse);
    const { one, states } = link(() => `ws://127.0.0.1:${door.port}/devtools/browser/x`);
    await one.set(true);
    assert.equal(await one.connect(150, false), null);
    assert.equal(states.at(-1), 'refused');
    assert.equal(one.willing, false);
    // 화면을 다시 열어도 그대로다
    await one.look();
    assert.equal(states.at(-1), 'refused');
    door.close();
  }
});

test('묻는 사이 끄면 늦게 열린 연결을 쓰지 않는다', async () => {
  const door = await listen(false);
  const { one, states } = link(() => `ws://127.0.0.1:${door.port}/devtools/browser/x`);
  await one.set(true);
  const asking = one.connect(200, false);
  await one.set(false);
  assert.equal(await asking, null);
  assert.equal(states.at(-1), 'off');
  door.close();
});

/** 앱이 대신 누르는 손의 대역 */
function helper(end: SettingEnd, pressed: boolean) {
  const did: string[] = [];
  const help: ChromeHelp = {
    setting: async (on) => {
      did.push(on ? '켜기' : '끄기');
      return end;
    },
    ready: async () => async (going) => {
      did.push('허용');
      while (pressed && going()) await new Promise((r) => setTimeout(r, 5));
      return pressed;
    },
  };
  return { did, help };
}

test('Chrome 설정이 꺼져 있으면 앱이 켜고, 스위치를 끌 때 되돌린다', async () => {
  const door = await listen(false);
  const { did, help } = helper('done', true);
  const at = () => (did.includes('켜기') ? `ws://127.0.0.1:${door.port}/devtools/browser/x` : null);
  const { one, make, states } = link(at, help);
  await one.set(true);
  await one.connect(150, true);
  assert.deepEqual(states, ['idle', 'setup', 'linking', 'linking', 'refused']);
  await make().set(false);
  assert.deepEqual(did, ['켜기', '허용', '끄기']);
  assert.deepEqual(make().view(), { on: false, state: 'off' });
  door.close();
});

test('앱이 켜지 못하면 일하다 다시 하지 않고, 그 사람이 누르면 다시 한다', async () => {
  const { did, help } = helper('failed', false);
  const { one, states } = link(() => null, help);
  await one.set(true);
  await one.connect(50, false);
  await one.connect(50, false);
  assert.deepEqual(did, ['켜기']);
  assert.equal(states.at(-1), 'setup');
  await one.connect(50, true);
  assert.deepEqual(did, ['켜기', '켜기']);
});

test('앱이 허용 창을 찾지 못하면 그 사람에게 눌러 달라고 한다', async () => {
  const door = await listen(false);
  const { help } = helper('done', false);
  const { one, states } = link(() => `ws://127.0.0.1:${door.port}/devtools/browser/x`, help);
  await one.set(true);
  await one.connect(100, false);
  assert.deepEqual(states.slice(-3), ['linking', 'asking', 'refused']);
  door.close();
});

test('되돌리지 못한 Chrome 설정은 알린다', async () => {
  const file = join(temp(), 'page.json');
  writeFileSync(file, JSON.stringify({ on: true, mine: true }));
  const { help } = helper('none', false);
  const one = new ChromeLink(file, { address: async () => null }, () => {}, undefined, help);
  await one.set(false);
  assert.deepEqual(one.view(), { on: false, state: 'off', left: true });
});

test('Chrome이 적어 둔 자리를 읽는다. 없거나 닫힌 자리는 null', async () => {
  const dir = temp();
  assert.equal(await new ChromeDoor(dir).address(), null);
  const door = await listen(true);
  mkdirSync(dir, { recursive: true });
  const path = '/devtools/browser/0a1b2c3d-0000-4000-8000-000000000000';
  writeFileSync(join(dir, 'DevToolsActivePort'), `${door.port}\n${path}`);
  assert.equal(await new ChromeDoor(dir).address(), `ws://127.0.0.1:${door.port}${path}`);
  door.close();
  await new Promise((done) => door.server.once('close', done));
  assert.equal(await new ChromeDoor(dir).address(), null);
  writeFileSync(join(dir, 'DevToolsActivePort'), `80\n@evil.example/x`);
  assert.equal(await new ChromeDoor(dir).address(), null);
});
