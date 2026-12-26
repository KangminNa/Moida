import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ChromeDoor } from './chrome-door';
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

function link(address: () => string | null) {
  const states: LinkState[] = [];
  const file = join(temp(), 'page.json');
  const make = () =>
    new ChromeLink(file, { address: async () => address() }, (v) => states.push(v.state));
  return { one: make(), make, states };
}

test('처음에는 꺼져 있고 묻지 않는다. 켠 것은 다음에도 남는다', async () => {
  const { one, make, states } = link(() => null);
  assert.deepEqual(one.view(), { on: false, state: 'off' });
  assert.equal(one.willing, false);
  assert.equal(await one.connect(100), null);
  await one.set(true);
  assert.deepEqual(states, ['idle', 'setup']);
  assert.equal(make().view().on, true);
  await one.set(false);
  assert.equal(make().view().on, false);
});

test('거절하거나 시간이 지나면 다시 켤 때까지 스스로 묻지 않는다', async () => {
  for (const refuse of [true, false]) {
    const door = await listen(refuse);
    const { one, states } = link(() => `ws://127.0.0.1:${door.port}/devtools/browser/x`);
    await one.set(true);
    assert.equal(await one.connect(150), null);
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
  const asking = one.connect(200);
  await one.set(false);
  assert.equal(await asking, null);
  assert.equal(states.at(-1), 'off');
  door.close();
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
