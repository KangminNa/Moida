import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type HandDriver, Hands, NO_CONFIRM } from '../hands';
import { HubLink } from '../hub-link';
import type { Socket } from '../hub-link-options';
import { NO_L2 } from '../l2';
import { Protocol } from '../protocol';
import type { ScriptSpec } from '../script';
import type { ReplyWatches } from '../watch/reply-watches';
import type { LocalScripts } from './local-scripts';
import { PcMcp } from './pc-mcp';
import { PcTools } from './pc-tools';
import { PcWatchTools } from './pc-watch-tools';

// 앱의 로컬 MCP (M3): 루프백 · 비밀 · 일 id를 보고, 스크립트는 앱이 먼저 돌리며 기록은 서버에 (끊기면 쌓았다가)

class FakeSocket implements Socket {
  readyState = 0;
  sent: { id: string; type: string; data: Record<string, unknown> }[] = [];
  private readonly on: Record<string, ((e: { data: unknown }) => void)[]> = {};
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    this.on[type] = [...(this.on[type] ?? []), fn];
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
}

const HUB = '0193e000-0000-7000-8000-0000000000cc';
const TASK = '0193e000-0000-7000-8000-0000000000dd';
const OTHER = '0193e000-0000-7000-8000-0000000000ee';
const GRANT = {
  id: '0193e000-0000-7000-8000-0000000000ff',
  hand: 'shell',
  target: '',
  mode: 'write',
  localOff: false,
};
const SCRIPT = {
  goal: '없는 손으로',
  scope: { hands: ['shell'], folders: ['/tmp'] },
  steps: [{ kind: 'exact', hand: 'shell', verb: 'run', args: { command: 'ls' } }],
  limits: { seconds: 5, retries: 0, l2_turns: 1 },
};

async function setup(opts: { welcome?: boolean; hands?: Hands } = {}) {
  const sockets: FakeSocket[] = [];
  const link = new HubLink({
    server: 'https://moida.example.com',
    token: 'tok',
    identity: { name: '노트북', os: 'linux', arch: 'x64', appVersion: '0.1.0' },
    hands: opts.hands ?? new Hands(),
    l2: NO_L2,
    confirm: NO_CONFIRM,
    socket: () => {
      const s = new FakeSocket();
      sockets.push(s);
      return s;
    },
  });
  link.connect();
  const socket = sockets[0] as FakeSocket;
  socket.open();
  if (opts.welcome !== false) {
    socket.deliver('welcome', { hubId: HUB });
    socket.deliver('grants', { paused: false, grants: [GRANT] });
  }
  const mcp = new PcMcp(new PcTools(link.local));
  const url = await mcp.start();
  let n = 0;
  const call = async (
    method: string,
    params: object,
    headers: Record<string, string> = {},
  ): Promise<{ status: number; body: Record<string, unknown> | null }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${mcp.secret}`,
        'content-type': 'application/json',
        'x-moida-task': TASK,
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  /** 도구 하나를 부르고 첫 글(JSON)을 읽는다 */
  const tool = async (name: string, args: object, task = TASK) => {
    const { body } = await call('tools/call', { name, arguments: args }, { 'x-moida-task': task });
    const result = body?.result as { content: { text: string }[]; isError?: boolean };
    return { ...JSON.parse(result.content[0]?.text ?? '{}'), isError: result.isError === true };
  };
  return { link, socket, sockets, mcp, url, call, tool };
}

test('비밀 · Origin · 일 id가 맞아야 부른다', async (t) => {
  const { mcp, url, call } = await setup();
  t.after(() => mcp.stop());
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
  assert.equal((await call('tools/list', {}, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call('tools/list', {}, { origin: 'https://evil.example' })).status, 403);
  const init = await call('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(
    ((init.body as { result: unknown }).result as { protocolVersion: string }).protocolVersion,
    '2025-06-18',
  );
  const list = await call('tools/list', {});
  const names = (
    (list.body as { result: unknown }).result as { tools: { name: string }[] }
  ).tools.map((t) => t.name);
  assert.deepEqual(names, [
    'pc_look',
    'pc_act',
    'pc_do',
    'pc_run',
    'pc_status',
    'pc_reply',
    'pc_stop',
  ]);
  const noTask = await call(
    'tools/call',
    { name: 'pc_look', arguments: {} },
    { 'x-moida-task': '' },
  );
  assert.equal(((noTask.body as { error: unknown }).error as { code: number }).code, -32602);
  assert.equal((await call('notifications/initialized', {})).status, 202);
});

test('새것이 깨운 차례(X-Moida-Read)는 읽는 도구만 보이고, 이름을 알아도 부르지 못한다 (8p장)', async (t) => {
  const { mcp, call, socket } = await setup();
  t.after(() => mcp.stop());
  const read = { 'x-moida-read': '1' };
  const list = await call('tools/list', {}, read);
  const { tools } = (list.body as { result: { tools: { name: string }[] } }).result;
  assert.deepEqual(
    tools.map((one) => one.name),
    ['pc_status'],
  );
  for (const name of ['pc_run', 'pc_do', 'pc_act', 'pc_look', 'pc_reply', 'pc_api_learn']) {
    const { body } = await call('tools/call', { name, arguments: { script: SCRIPT } }, read);
    const result = body?.result as { content: { text: string }[]; isError?: boolean };
    assert.equal(result.isError, true);
    assert.equal(JSON.parse(result.content[0]?.text ?? '{}').code, 'read_only', name);
  }
  assert.ok(!socket.sent.some((m) => m.type === 'script.local'));
});

test('pc_do: 단계는 2~8개이고 단계마다 할 일이 있어야 한다 (D1b)', async (t) => {
  const { mcp, tool } = await setup();
  t.after(() => mcp.stop());
  for (const steps of [[{ do: '하나' }], Array(9).fill({ do: '많음' }), [{ do: '하나' }, {}], '글'])
    assert.equal((await tool('pc_do', { goal: 'g', steps })).isError, true);
});

test('지켜보기 도구(V5b)는 화면을 다룰 수 있는 컴퓨터에만 있다', () => {
  const names = (watches?: ReplyWatches) =>
    new PcTools({} as LocalScripts, watches).list(null).map((t) => t.name);
  assert.equal(
    names().some((n) => PcWatchTools.NAMES.has(n)),
    false,
  );
  assert.deepEqual(
    names({} as ReplyWatches).filter((n) => PcWatchTools.NAMES.has(n)),
    [...PcWatchTools.NAMES],
  );
});

test('pc_run은 앱이 먼저 돌리고 기록(script.local → 사건)을 서버에 올린다. 다른 일은 보지 못한다', async (t) => {
  const { mcp, socket, tool } = await setup();
  t.after(() => mcp.stop());
  const bad = await tool('pc_run', { script: { ...SCRIPT, scope: { hands: ['browser'] } } });
  assert.equal(bad.isError, true);
  assert.equal(bad.code, 'invalid');
  const run = await tool('pc_run', { request_id: 'r1', script: SCRIPT, wait_seconds: 2 });
  assert.equal(run.origin, 'local');
  assert.equal(run.status, 'escalated');
  const local = socket.sent.find((m) => m.type === 'script.local');
  assert.equal(local?.data.id, run.id);
  assert.equal(local?.data.taskId, TASK);
  const kinds = socket.sent.filter((m) => m.type === 'event').map((m) => m.data.kind);
  assert.ok(kinds.includes('escalate'));
  // 같은 request_id는 처음 스크립트
  assert.equal((await tool('pc_run', { request_id: 'r1', script: SCRIPT })).id, run.id);
  // 다른 일의 것은 없는 것
  const other = await tool('pc_status', { script_id: run.id }, OTHER);
  assert.equal(other.code, 'not_found');
  const replied = await tool('pc_reply', {
    script_id: run.id,
    steps: [{ kind: 'exact', hand: 'shell', verb: 'run', args: { command: 'pwd' } }],
    wait_seconds: 2,
  });
  assert.equal(replied.status, 'escalated');
  const reply = socket.sent.find((m) => m.type === 'event' && m.data.kind === 'reply');
  assert.deepEqual(reply?.data.data, { steps: 1 });
  const stopped = await tool('pc_stop', { script_id: run.id });
  assert.ok(['stopped', 'escalated'].includes(stopped.status));
  const end = await tool('pc_status', { script_id: run.id, wait_seconds: 2 });
  assert.equal(end.status, 'stopped');
});

test('그 일의 AI가 끝나면 묻고 있던 스크립트도 끝난다. 사람이 누른 답과 다른 일의 것은 둔다', async (t) => {
  const { mcp, link, tool } = await setup();
  t.after(() => mcp.stop());
  const mine = await tool('pc_run', { script: SCRIPT, wait_seconds: 1 });
  assert.equal(mine.status, 'escalated');
  // 손은 하나라 뒤의 것은 줄을 선다
  const other = await tool('pc_run', { script: SCRIPT, wait_seconds: 0 }, OTHER);
  const reply = link.local.run(TASK, SCRIPT as ScriptSpec, false, null, {
    logged: SCRIPT as ScriptSpec,
    watchId: '0193e000-0000-7000-8000-0000000000aa',
    sends: () => true,
  });
  link.local.left(TASK);
  const end = await tool('pc_status', { script_id: mine.id, wait_seconds: 2 });
  assert.deepEqual([end.status, end.summary], ['stopped', 'Moda의 일이 끝나 멈췄어요']);
  const next = await tool('pc_status', { script_id: other.id, wait_seconds: 2 }, OTHER);
  assert.equal(next.status, 'escalated', '다른 일의 것은 차례가 와 이어 한다');
  assert.equal(link.local.get(TASK, reply).endedAt, null);
  // 러너가 꺼지면 남은 일도 모두
  link.local.left(null);
  const last = await tool('pc_status', { script_id: other.id, wait_seconds: 2 }, OTHER);
  assert.equal(last.status, 'stopped');
  assert.equal((await link.local.wait(TASK, reply, 1000)).status, 'escalated');
  link.local.stop(TASK, reply);
});

test('서버가 기록을 받지 않으면(error re) 그 스크립트를 멈춘다', async (t) => {
  const { mcp, socket, tool } = await setup();
  t.after(() => mcp.stop());
  const run = await tool('pc_run', { script: SCRIPT, wait_seconds: 1 });
  const local = socket.sent.find((m) => m.type === 'script.local');
  socket.deliver('error', {
    re: local?.id,
    code: 'not_my_task',
    message: '이 앱의 러너가 쥔 일이 아니에요',
  });
  const end = await tool('pc_status', { script_id: run.id, wait_seconds: 2 });
  assert.equal(end.status, 'stopped');
  assert.equal(end.refused, 'not_my_task');
});

test('권한을 받은 적이 없으면 offline, 끊긴 뒤에는 돌리고 기록은 다시 붙으면 올린다', async (t) => {
  const fresh = await setup({ welcome: false });
  t.after(() => fresh.mcp.stop());
  assert.equal((await fresh.tool('pc_look', {})).code, 'offline');

  const { mcp, socket, sockets, tool, link } = await setup();
  t.after(() => {
    link.close();
    return mcp.stop();
  });
  socket.close();
  const run = await tool('pc_run', { script: SCRIPT, wait_seconds: 1 });
  assert.equal(run.status, 'escalated');
  await new Promise((r) => setTimeout(r, 1100));
  const again = sockets[1] as FakeSocket;
  again.open();
  assert.equal(again.sent.filter((m) => m.type !== 'hello').length, 0);
  again.deliver('welcome', { hubId: HUB });
  const types = again.sent.map((m) => (m.type === 'event' ? `event:${m.data.kind}` : m.type));
  assert.equal(types[0], 'hello');
  assert.equal(types[1], 'script.local');
  assert.ok(types.includes('event:escalate'));
});

test('앱이 쥐지 않은 로컬 스크립트를 서버가 다시 보내면 돌리지 않고 끝을 알린다', async (t) => {
  const { mcp, socket } = await setup();
  t.after(() => mcp.stop());
  const id = '0193e000-0000-7000-8000-0000000000ab';
  socket.deliver('script', { id, dryRun: false, local: true, script: SCRIPT });
  const end = socket.sent.find((m) => m.type === 'event' && m.data.scriptId === id);
  assert.equal(end?.data.kind, 'script.end');
  assert.deepEqual(end?.data.data, {
    status: 'failed',
    summary: '앱이 다시 켜져 이어 하지 않았어요',
  });
  assert.equal(socket.sent.filter((m) => m.data.kind === 'step.start').length, 0);
});

test('서버가 맡긴 화면 일이 끝나면 이어받은 Moda가 바로 한다. 보기만 했으면 이어서 누를 때까지 붙든다', async (t) => {
  const verb = (mode: 'read' | 'write') => ({
    mode,
    target: () => null,
    confirm: () => false,
    run: async () => ({}),
  });
  const desktop = {
    name: 'desktop',
    verbs: { do: verb('write'), screen: verb('read') },
    matches: async () => false,
    glance: async () => '',
  } as unknown as HandDriver;
  const { link, mcp, socket, tool } = await setup({ hands: new Hands([desktop]) });
  t.after(() => mcp.stop());
  socket.deliver('grants', { paused: false, grants: [{ ...GRANT, hand: 'desktop' }] });
  /** 서버가 맡긴 한 단계를 끝까지 */
  const serve = async (step: string) => {
    const id = crypto.randomUUID();
    socket.deliver('script', {
      id,
      dryRun: false,
      script: {
        goal: '민준에게 안녕 보내기',
        scope: { hands: ['desktop'] },
        steps: [{ kind: 'exact', hand: 'desktop', verb: step, args: {} }],
        limits: { seconds: 5, retries: 0, l2_turns: 0 },
      },
    });
    const ended = () =>
      socket.sent.find((m) => m.data.scriptId === id && m.data.kind === 'script.end');
    for (let i = 0; i < 100 && !ended(); i++) await new Promise((r) => setTimeout(r, 10));
    const end = ended()?.data.data as { status: string } | undefined;
    assert.equal(end?.status, 'done');
  };
  const act = { why: '이어서', steps: [{ verb: 'do' }], look: 'none', wait_seconds: 1 };
  await serve('do');
  const next = await tool('pc_act', act);
  assert.equal(next.status, 'done', JSON.stringify(next.waiting));
  link.local.left(TASK);
  await serve('screen');
  const held = await tool('pc_act', act, OTHER);
  assert.deepEqual([held.status, held.waiting], ['running', { for: 'queue', ahead: 1 }]);
  await tool('pc_stop', { script_id: held.id }, OTHER);
});

test('pc_teach: 아이콘 사진은 Moda의 답에만 붙고, Chrome 직접 연결이 없으면 도구가 없다', async () => {
  const ran: ScriptSpec[] = [];
  const scripts = {
    run: (_: string, script: ScriptSpec) => {
      ran.push(script);
      return 's1';
    },
    wait: async () => ({ id: 's1', status: 'done', result: { icons: [{ icon: 7 }] } }),
  } as unknown as LocalScripts;
  const icons = { taken: (id: string) => (id === 's1' ? [{ icon: 7, photo: 'QUJD' }] : []) };
  const tools = new PcTools(scripts, undefined, undefined, undefined, undefined, {
    ...{ icons, teach: { items: [], start: () => false, fix: () => assert.fail() } },
  });
  assert.ok(tools.list(null).some((x) => x.name === 'pc_teach'));
  assert.ok(!tools.list('arrive').some((x) => x.name === 'pc_teach'));
  // 보여 주면 배우기도 같다. 남이 쓴 글로 시작한 차례에서는 부르지 못한다
  assert.ok(tools.list(null).some((x) => x.name === 'pc_learn'));
  for (const read of ['arrive', 'reply'] as const) {
    assert.ok(!tools.list(read).some((x) => x.name === 'pc_learn'));
    const no = await tools.call('t1', 'pc_learn', { step: 'start', name: '휴가' }, read);
    assert.equal(no.isError, true);
  }
  assert.ok(!new PcTools(scripts).list(null).some((x) => x.name === 'pc_teach'));
  const args = { site: 'erp.example', step: 'save', icon: 7, name: '메신저', more: 1 };
  const { content } = await tools.call('t1', 'pc_teach', args, null);
  assert.deepEqual(content.slice(1), [
    { type: 'text', text: 'icon 7' },
    { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' },
  ]);
  const [step] = ran[0]?.steps ?? [];
  assert.deepEqual(step, {
    ...{ kind: 'exact', hand: 'desktop', verb: 'site.teach' },
    args: { site: 'erp.example', step: 'save', icon: 7, name: '메신저' },
  });
  const read = await tools.call('t1', 'pc_teach', args, 'reply');
  assert.equal(read.isError, true);
  assert.equal(ran.length, 1);
});
