import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DirectReport } from './direct/direct-report';
import { type HandDriver, Hands, NO_CONFIRM, type VerbContext } from './hands';
import { HubLink } from './hub-link';
import type { Socket } from './hub-link-options';
import { LoginError } from './hub-login';
import { NO_L2 } from './l2';
import { Protocol } from './protocol';
import type { SessionOrders } from './sessions/session-state';

// 가짜 소켓으로 서버 쪽을 흉내 낸다. 허브가 보내는 것은 모두 protocol.v1에 맞아야 한다

class FakeSocket implements Socket {
  readyState = 0;
  sent: { type: string; data: Record<string, unknown> }[] = [];
  private readonly on: Record<string, ((e: { data: unknown }) => void)[]> = {};
  constructor(
    readonly url: string,
    readonly token: string,
  ) {}
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    const list = this.on[type] ?? [];
    list.push(fn);
    this.on[type] = list;
  }
  send(text: string): void {
    const msg = JSON.parse(text);
    assert.deepEqual(Protocol.problems('up', msg), []);
    this.sent.push(msg);
  }
  close(): void {
    this.readyState = 3;
    for (const fn of this.on.close ?? []) fn({ data: null });
  }
  open(): void {
    this.readyState = 1;
    for (const fn of this.on.open ?? []) fn({ data: null });
  }
  deliver(type: string, data: Record<string, unknown>): void {
    const msg = { type, id: crypto.randomUUID(), ts: new Date().toISOString(), data };
    for (const fn of this.on.message ?? []) fn({ data: JSON.stringify(msg) });
  }
  raw(value: unknown): void {
    for (const fn of this.on.message ?? []) fn({ data: JSON.stringify(value) });
  }
}

const HUB = '0193e000-0000-7000-8000-0000000000cc';
const SCRIPT = '0193e000-0000-7000-8000-0000000000aa';

function setup(
  sessions?: SessionOrders,
  hands = new Hands(),
  asksGrants?: boolean,
  direct?: DirectReport,
) {
  const sockets: FakeSocket[] = [];
  const link = new HubLink({
    sessions,
    asksGrants,
    direct,
    server: 'https://moida.example.com/',
    token: 'tok',
    identity: { name: '노트북', os: 'linux', arch: 'x64', appVersion: '0.1.0' },
    hands,
    l2: NO_L2,
    confirm: NO_CONFIRM,
    socket: (url, token) => {
      const s = new FakeSocket(url, token);
      sockets.push(s);
      return s;
    },
  });
  link.connect();
  const socket = sockets[0] as FakeSocket;
  socket.open();
  return { link, socket, sockets };
}

const script = (id = SCRIPT) => ({
  id,
  dryRun: false,
  script: {
    goal: '없는 손',
    scope: { hands: ['browser'] },
    steps: [{ kind: 'exact', hand: 'browser', verb: 'open' }],
    limits: { seconds: 5, retries: 0, l2_turns: 1 },
  },
});

test('wss 주소에 토큰으로 붙고 hello부터 보낸다', () => {
  const { socket, link } = setup();
  assert.equal(socket.url, 'wss://moida.example.com/api/hub');
  assert.equal(socket.token, 'tok');
  assert.equal(socket.sent[0]?.type, 'hello');
  assert.deepEqual(socket.sent[0]?.data.l2, { ready: false, model: null });
  socket.deliver('welcome', { hubId: HUB });
  socket.deliver('grants', { paused: false, grants: [] });
  assert.deepEqual(link.status, {
    name: '노트북',
    hands: [],
    grants: [],
    waits: [],
    shares: [],
    asks: [],
    connected: true,
    hubId: HUB,
    paused: false,
    running: 0,
    refused: null,
  });
});

test('스크립트는 id마다 한 번만 돌고, 다시 받으면 끝을 다시 알린다', async () => {
  const { socket, link } = setup();
  socket.deliver('welcome', { hubId: HUB });
  socket.deliver('script', script());
  await new Promise((r) => setTimeout(r, 20));
  // 손이 없어 모르는 동작: Moda에게 묻는다
  assert.equal(socket.sent.at(-1)?.data.kind, 'escalate');
  assert.equal(link.status.running, 1);
  socket.deliver('script', script());
  socket.deliver('stop', { id: SCRIPT });
  await new Promise((r) => setTimeout(r, 20));
  const ends = () => socket.sent.filter((m) => m.type === 'event' && m.data.kind === 'script.end');
  assert.equal(ends().length, 1);
  assert.equal((ends()[0]?.data.data as { status: string } | undefined)?.status, 'stopped');
  socket.deliver('script', script());
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ends().length, 2);
  assert.equal(socket.sent.filter((m) => m.data.kind === 'step.start').length, 1);
});

test('프로토콜과 다른 서버 메시지는 버리고 연결은 둔다', () => {
  const { socket, link } = setup();
  socket.raw({ type: 'welcome', id: 'nope', data: { hubId: HUB } });
  socket.raw({ type: 'launch', id: crypto.randomUUID(), data: {} });
  assert.equal(link.status.connected, false);
  socket.deliver('welcome', { hubId: HUB });
  assert.equal(link.status.connected, true);
});

test('refused면 다시 붙지 않는다, 끊기면 다시 붙는다', async () => {
  const a = setup();
  a.socket.raw({ type: 'refused', code: 'forbidden' });
  a.socket.close();
  assert.equal(a.link.status.refused, 'forbidden');

  const b = setup();
  b.socket.deliver('welcome', { hubId: HUB });
  b.socket.close();
  assert.equal(b.link.status.connected, false);
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(b.sockets.length, 2);
  b.link.close();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(a.sockets.length, 1);
});

test('그 컴퓨터의 멈춤 · 권한 끄기를 서버에 알린다', () => {
  const { socket, link } = setup();
  socket.deliver('welcome', { hubId: HUB });
  const grantId = '0193e000-0000-7000-8000-0000000000bb';
  socket.deliver('grants', {
    paused: false,
    grants: [
      {
        id: grantId,
        hand: 'browser',
        target: '',
        mode: 'read',
        localOff: false,
        createdAt: '2026-12-17T00:00:00Z',
      },
    ],
  });
  link.pause(true);
  link.grantOff(grantId);
  link.grantOff('0193e000-0000-7000-8000-0000000000ff');
  assert.equal(link.halt('hotkey'), 0, '도는 스크립트가 없어도 서버에는 알린다');
  assert.deepEqual(
    socket.sent.slice(1).map((m) => m.type),
    ['pause', 'grant.off', 'halt'],
  );
  assert.deepEqual(socket.sent.at(-1)?.data, { reason: 'hotkey' });
});

test('끊긴 사이에 누른 멈춤은 다시 붙자마자 보내고, 서버가 받을 때까지 풀리지 않는다', async () => {
  const { socket, sockets, link } = setup();
  const grants = (to: FakeSocket, paused: boolean) => to.deliver('grants', { paused, grants: [] });
  socket.deliver('welcome', { hubId: HUB });
  grants(socket, false);
  assert.equal(link.status.paused, false);
  socket.close();
  link.pause(true);
  link.halt('hotkey');
  assert.equal(link.status.paused, true, '끊겨 있어도 화면은 바로 멈춤');
  await new Promise((r) => setTimeout(r, 1100));
  const again = sockets[1] as FakeSocket;
  again.open();
  again.deliver('welcome', { hubId: HUB });
  assert.deepEqual(
    again.sent.slice(1, 3).map((m) => [m.type, m.data]),
    [
      ['pause', { paused: true }],
      ['halt', { reason: 'hotkey' }],
    ],
  );
  grants(again, false);
  assert.equal(link.status.paused, true, '서버의 옛 값으로 풀리지 않는다');
  grants(again, true);
  grants(again, false);
  assert.equal(link.status.paused, false, '서버가 받은 뒤에는 웹에서 다시 켤 수 있다');
  link.close();
});

test('토큰 함수는 연결할 때마다 묻고, 로그인이 거절되면 다시 붙지 않는다', async () => {
  const sockets: FakeSocket[] = [];
  const asked: string[] = [];
  let refuse = false;
  const statuses: (string | null)[] = [];
  const link = new HubLink({
    server: 'https://moida.example.com',
    token: async () => {
      if (refuse) throw new LoginError('거절');
      asked.push('t');
      return `tok${asked.length}`;
    },
    identity: { name: '노트북', os: 'linux', arch: 'x64', appVersion: '0.1.0' },
    hands: new Hands(),
    l2: NO_L2,
    confirm: NO_CONFIRM,
    socket: (url, token) => {
      const s = new FakeSocket(url, token);
      sockets.push(s);
      return s;
    },
    onStatus: (s) => statuses.push(s.refused),
  });
  link.connect();
  await new Promise((done) => setImmediate(done));
  assert.equal(sockets[0]?.token, 'tok1');
  refuse = true;
  link.close();
  link.connect();
  await new Promise((done) => setImmediate(done));
  assert.equal(sockets.length, 1);
  assert.equal(link.status.refused, 'login');
  assert.equal(statuses.at(-1), 'login');
});

test('세션 탭: 상태를 프로토콜 모양으로 보내고 다시 붙으면 다시, 웹의 켜기 · 가져오기를 넘긴다 (L1)', () => {
  const orders: unknown[] = [];
  const { link, socket, sockets } = setup({
    set: (on, from, tools) => orders.push(['set', on, from, tools]),
    importNow: () => orders.push(['import']),
  });
  const recent = Array.from({ length: 25 }, (_, i) => ({
    tool: 'claude_code' as const,
    name: `세션 ${i}`,
    bytes: 10,
    at: '2026-12-20T00:00:00Z',
    sent: i % 2 === 0,
  }));
  link.sessionsState({
    tools: [{ tool: 'claude_code', label: 'Claude Code', files: 25, bytes: 250, due: 3 }],
    recent,
    busy: null,
    last: { at: '2026-12-20T00:00:00Z', sent: 2, same: 1, failed: 0, stopped: null },
    auto: {
      on: true,
      since: null,
      tools: ['claude_code'],
      asked: true,
      nextAt: '2026-12-20T00:05:00Z',
      last: null,
      cliToo: false,
    },
  });
  const sent = socket.sent.at(-1) as { type: string; data: Record<string, unknown> };
  assert.equal(sent?.type, 'sessions.state');
  assert.equal((sent.data.recent as unknown[]).length, 20);
  assert.equal('asked' in (sent.data.auto as object), false, '앱 화면만의 칸은 싣지 않는다');
  socket.close();
  link.connect();
  const again = sockets.at(-1) as FakeSocket;
  again.open();
  again.deliver('welcome', { hubId: HUB });
  assert.equal(again.sent.at(-1)?.type, 'sessions.state');
  again.deliver('sessions.set', { on: true, from: 'now', tools: null });
  again.deliver('sessions.import', {});
  assert.deepEqual(orders, [['set', true, 'now', null], ['import']]);
});

test('직접 연 세션: welcome 뒤에만 보내고, 다시 붙으면 다시 보내고, 옛 서버면 멈춘다 (5p-4)', () => {
  const report = new DirectReport();
  const { link, socket, sockets } = setup(undefined, undefined, undefined, report);
  const put = (session: string) =>
    report.put([
      { tool: 'codex', session, folder: 'shop', state: 'wait', at: '2026-12-28T09:00:00.000Z' },
    ]);
  const said = (s: FakeSocket) => s.sent.filter((m) => m.type === 'direct.state').length;
  put('a');
  assert.equal(said(socket), 0, 'welcome 전');
  socket.deliver('welcome', { hubId: HUB });
  assert.equal(said(socket), 1);
  socket.deliver('error', { re: crypto.randomUUID(), code: 'invalid_request' });
  put('b');
  assert.equal(said(socket), 2, '다른 메시지의 거절로는 멈추지 않는다');
  socket.close();
  link.connect();
  const again = sockets.at(-1) as FakeSocket;
  again.open();
  again.deliver('welcome', { hubId: HUB });
  assert.equal(said(again), 1);
  again.deliver('error', { re: null, code: 'invalid_request' });
  put('c');
  assert.equal(said(again), 1);
  assert.equal(link.connected, true);
});

// 남이 허락받아 시킨 일 (O5b 2026-12-23): 앱이 권한 ∩ 허락을 스스로 보고, 허락이 끝나면 도는 것을 멈춘다
const SHARE = '0193e000-0000-7000-8000-0000000000dd';
class SlowFiles implements HandDriver {
  readonly name = 'files' as const;
  private readonly look = {
    mode: 'read' as const,
    target: (a: Readonly<Record<string, unknown>>) => String(a.path),
    confirm: () => false,
  };
  readonly verbs = {
    list: { ...this.look, run: async () => ({ entries: [] }) },
    wait: {
      ...this.look,
      run: (_a: unknown, { signal }: VerbContext) =>
        new Promise<never>((_done, fail) => {
          signal.addEventListener('abort', () => fail(new Error('멈춤')));
        }),
    },
    keep: { ...this.look, ownerOnly: true as const, run: async () => ({}) },
  };
  async matches(): Promise<boolean> {
    return true;
  }
  async glance(): Promise<string> {
    return '';
  }
}
const grants = (shares: object[], more: object = {}) => ({
  paused: false,
  grants: [{ id: SCRIPT, hand: 'files', target: '/work', mode: 'write', localOff: false }],
  shares,
  asks: [],
  ...more,
});
const shared = (more: object = {}) => ({
  id: SHARE,
  personId: null,
  name: '강민',
  hand: 'files',
  target: '/work',
  mode: 'read',
  until: null,
  ...more,
});
const guestScript = (verb: string, path = '/work') => ({
  id: SCRIPT,
  dryRun: false,
  guest: { personId: null },
  script: {
    goal: '파일 보기',
    scope: { hands: ['files'], folders: [path] },
    steps: [{ kind: 'exact', hand: 'files', verb, args: { path } }],
    limits: { seconds: 5, retries: 0, l2_turns: 0 },
  },
});
const endOf = (socket: FakeSocket) =>
  socket.sent.find((m) => m.data.kind === 'script.end')?.data.data as
    | { status: string; error?: string }
    | undefined;
const rest = (ms = 30) => new Promise((r) => setTimeout(r, ms));
function guestSetup(shares: object[], more: object = {}) {
  const made = setup(undefined, new Hands([new SlowFiles()]));
  made.socket.deliver('welcome', { hubId: HUB });
  made.socket.deliver('grants', grants(shares, more));
  return made;
}

test('허락 안이면 하고, 허락이 없거나 폴더 밖이거나 권한이 꺼졌으면 앱도 막는다 (O5b)', async () => {
  const cases: [object[], object, string, string][] = [
    [[shared()], {}, '/work', 'done'],
    [[], {}, '/work', 'failed'],
    [[shared({ personId: HUB })], {}, '/work', 'failed'],
    [[shared({ target: '/work/a' })], {}, '/work', 'failed'],
    [[shared({ until: new Date(Date.now() - 1000).toISOString() })], {}, '/work', 'failed'],
    [[shared()], { grants: [] }, '/work', 'failed'],
  ];
  for (const [shares, more, path, want] of cases) {
    const { socket } = guestSetup(shares, more);
    socket.deliver('script', guestScript('list', path));
    await rest();
    assert.equal(endOf(socket)?.status, want, JSON.stringify([shares, more, endOf(socket)]));
  }
});

test('주인만 하는 동작은 허락이 있어도 안 된다 (O5b)', async () => {
  const { socket } = guestSetup([shared()]);
  socket.deliver('script', guestScript('keep'));
  await rest();
  assert.equal(endOf(socket)?.status, 'failed');
});

test('도는 중에 거두거나 기한이 지나면 멈춘다. 주인의 일은 그대로 (O5b)', async () => {
  const revoked = guestSetup([shared()]);
  revoked.socket.deliver('script', guestScript('wait'));
  await rest();
  assert.equal(revoked.link.status.running, 1);
  revoked.link.grantOff(SHARE);
  assert.deepEqual(revoked.socket.sent.at(-1)?.data, { shareId: SHARE });
  revoked.socket.deliver('grants', grants([]));
  await rest();
  assert.equal(endOf(revoked.socket)?.status, 'stopped');

  const until = new Date(Date.now() + 80).toISOString();
  const timed = guestSetup([shared({ until })]);
  timed.socket.deliver('script', guestScript('wait'));
  await rest(200);
  assert.equal(endOf(timed.socket)?.status, 'stopped');
  assert.deepEqual(timed.link.status.shares, []);

  const own = guestSetup([shared()]);
  own.socket.deliver('script', { ...guestScript('wait'), guest: undefined });
  await rest();
  own.socket.deliver('grants', grants([]));
  await rest();
  assert.equal(own.link.status.running, 1);
  own.socket.deliver('stop', { id: SCRIPT });
  await rest();
});

test('앱에서 직접 준 권한은 이어져 있을 때만 서버에 보낸다 (처음 준비)', () => {
  const { link, socket } = setup(undefined, undefined, true);
  link.grantGive('desktop', '');
  socket.deliver('welcome', { hubId: HUB });
  link.grantGive('files', '/Users/me/code');
  assert.deepEqual(
    socket.sent.filter((m) => m.type === 'grant.give').map((m) => m.data),
    [{ hand: 'files', target: '/Users/me/code', mode: 'write' }],
  );
});

test('새 권한은 허용하기 전까지 꺼져 있고, 기다리는 것에만 답을 보낸다 (5z-4)', () => {
  assert.equal(setup().socket.sent[0]?.data.confirms, undefined);
  const { link, socket } = setup(undefined, undefined, true);
  assert.equal(socket.sent[0]?.data.confirms, true);
  socket.deliver('welcome', { hubId: HUB });
  const wait = { id: SHARE, hand: 'files', target: '/home', mode: 'write' };
  socket.deliver('grants', grants([], { waits: [wait] }));
  assert.deepEqual(link.status.waits, [wait]);
  assert.deepEqual(
    link.status.grants.map((g) => g.target),
    ['/work'],
  );
  link.grantAnswer(SCRIPT, true);
  link.grantAnswer(SHARE, true);
  assert.deepEqual(
    socket.sent.filter((m) => m.type === 'grant.answer').map((m) => m.data),
    [{ grantId: SHARE, ok: true }],
  );
  // 서버가 켠 권한으로 다시 보낸다
  socket.deliver('grants', grants([]));
  assert.deepEqual(link.status.waits, []);
});
