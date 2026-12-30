import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { BookFile } from '../book-file';
import type { LocalScripts } from '../local/local-scripts';
import { PcTools, type ReadTurn } from '../local/pc-tools';
import { Permits } from '../permits';
import { type Envelope, Protocol, type UpType } from '../protocol';
import type { SavedApi } from '../site/site-book';
import type { Json } from '../site/site-call';
import { type FlowLine, SiteFlows } from './site-flows';

// 새것 확인의 관리자와 pc_flow (docs/허브.md 8p장): 서버와의 약속 · 켜고 끄기 · 읽기만 하는 차례

const home = mkdtempSync(join(tmpdir(), 'site-flows-'));
after(() => rmSync(home, { recursive: true, force: true }));

const TASK = '0193e000-0000-7000-8000-0000000000dd';
const MIN = 60_000;
const API = {
  id: '0193e000-0000-7000-8000-0000000000f8',
  site: 'intra.test',
  name: '쪽지 목록',
  what: '받은 쪽지',
  plan: {
    method: 'GET',
    origin: 'https://intra.test',
    path: '/api/notes',
    body: null,
    slots: [],
    fields: [
      { at: 'items[].id', type: 'number' },
      { at: 'items[].hit', type: 'number' },
      { at: 'items[].title', type: 'text' },
      { at: 'total', type: 'number' },
    ],
  },
} as SavedApi;
const GRANT = { id: 'g', hand: 'desktop', target: '', mode: 'read', localOff: false } as const;
const SAVE = {
  step: 'save',
  site: 'https://intra.test/notes',
  name: '사내 쪽지',
  api: '쪽지 목록',
  key: 'items[].id',
  instruction: '읽고 할 일을 정리해 줘',
};

let files = 0;

/** 앱 하나와 서버 흉내: 저장에는 on으로 답한다 */
function app(file = `f${++files}.json`) {
  let hits = 0;
  const w = {
    file,
    now: 0,
    ids: [1, 2, 3],
    connected: true,
    answers: true as boolean | { code: string; message: string },
    permits: new Permits(false, [GRANT]) as Permits | null,
    sent: [] as { type: UpType; id: string; data: Record<string, unknown> }[],
    flows: null as unknown as SiteFlows,
    down(type: string, data: object) {
      const msg = { type, id: crypto.randomUUID(), ts: new Date().toISOString(), data };
      assert.deepEqual(Protocol.problems('down', msg), []);
      return w.flows.take(msg as unknown as Envelope);
    },
    of: (type: string) => w.sent.filter((m) => m.type === type).map((m) => m.data),
    async tool(args: object, read: ReadTurn = null) {
      const tools = new PcTools({} as LocalScripts, undefined, w.flows);
      const out = await tools.call(TASK, 'pc_flow', args as Record<string, unknown>, read);
      return JSON.parse(String(out.content[0]?.text));
    },
    /** 새것이 오고 모으는 시간까지 지난 뒤 */
    async arrive(...ids: number[]) {
      w.ids = [...ids, ...w.ids];
      w.now += 5 * MIN;
      await w.flows.tick();
      w.now += 2 * MIN;
      await w.flows.tick();
      return w.of('flow.new').at(-1) as { flowId: string; batch: string; count: number };
    },
  };
  w.flows = new SiteFlows({
    value: async () => ({
      api: API,
      value: { items: w.ids.map((id) => ({ id, hit: ++hits, title: `쪽지 ${id}` })) } as Json,
    }),
    show: () => {},
    now: () => w.now,
  });
  w.flows.use(
    new BookFile<FlowLine>(join(home, file), 'flows'),
    (type, data) => {
      if (!w.connected) return null;
      const msg = Protocol.up(type, data);
      assert.deepEqual(Protocol.problems('up', msg), []);
      w.sent.push(msg as never);
      if (type === 'flow.state' && data.why === 'saved' && w.answers !== false)
        queueMicrotask(() => {
          if (w.answers === true) w.down('flow.set', { flowId: data.flowId, state: 'on' });
          else w.down('error', { ...(w.answers as object), re: msg.id });
        });
      return msg.id;
    },
    () => w.permits,
  );
  return w;
}

test('켜면 지금 있는 것은 읽은 것으로 치고, 새것이 오면 수만 서버에 알린다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  const on = await a.tool(SAVE);
  assert.deepEqual([on.already_there, on.every_minutes], [3, 5]);
  const said = a.of('flow.state')[0];
  assert.deepEqual([said?.why, said?.taskId, said?.site], ['saved', TASK, 'intra.test']);
  assert.equal(await a.arrive(), undefined, '새것이 없으면 알리지 않는다');

  const fresh = await a.arrive(4, 5);
  assert.deepEqual(fresh, { flowId: on.flow_id, batch: fresh.batch, count: 2, missed: false });
  assert.equal(JSON.stringify(a.sent).includes('쪽지 4'), false, '글은 서버로 가지 않는다');
  a.down('flow.turn', { flowId: fresh.flowId, batch: fresh.batch, state: 'working', taskId: TASK });
  const read = await a.tool({ step: 'read', flow_id: on.flow_id, batch: fresh.batch }, 'arrive');
  assert.deepEqual(
    JSON.parse(read.read).map((r: { title: string }) => r.title),
    ['쪽지 4', '쪽지 5'],
  );
});

test('번호 칸이 아니거나 부를 때마다 바뀌는 칸은 받지 않는다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  for (const key of ['total', 'items[].no', 'items[].hit'])
    assert.equal((await a.tool({ ...SAVE, key })).code, 'invalid_input', key);
  assert.equal((await a.tool({ ...SAVE, every_minutes: 1 })).code, 'invalid_input');
  assert.equal(a.sent.length, 0);
});

test('서버가 거절하거나 끊겨 있거나 권한이 없으면 켜지지 않는다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  a.answers = { code: 'not_my_task', message: '이 컴퓨터의 일이 아니에요' };
  assert.equal((await a.tool(SAVE)).code, 'not_my_task');
  assert.equal(a.of('flow.state').at(-1)?.state, 'gone', '늦게 받았더라도 지우게');
  a.connected = false;
  assert.equal((await a.tool(SAVE)).code, 'offline');
  a.connected = true;
  a.permits = new Permits(false, []);
  assert.equal((await a.tool(SAVE)).code, 'no_grant');
  a.permits = null;
  assert.equal((await a.tool(SAVE)).code, 'paused');
  assert.deepEqual(a.flows.ids, []);
});

test('같은 이름으로 다시 켜면 바꾸고, 아직 넘기지 못한 것은 잃지 않는다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  const first = await a.tool(SAVE);
  const sent = await a.arrive(4);
  const again = await a.tool({ ...SAVE, instruction: '한 줄로', every_minutes: 10 });
  assert.equal(again.flow_id, first.flow_id);
  assert.equal(a.flows.views.length, 1);
  a.now += MIN;
  await a.flows.tick();
  assert.equal(a.of('flow.new').at(-1)?.batch, sent.batch, '답을 못 받은 묶음은 다시');
});

test('웹에서 끄면 쉬고, 이 컴퓨터에서 끈 것은 끊겨 있어도 서버가 받을 때까지 지킨다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  const { flow_id: id } = await a.tool(SAVE);
  a.down('flow.set', { flowId: id, state: 'off' });
  assert.equal(await a.arrive(4), undefined);
  a.down('flow.set', { flowId: id, state: 'on' });
  assert.equal((await a.arrive()).count, 1, '꺼 둔 사이 온 것');

  a.connected = false;
  a.flows.turn(id, false);
  a.flows.close();
  // 앱을 다시 켜고 붙는다: 서버는 아직 켜진 것으로 안다
  const b = app(a.file);
  t.after(() => b.flows.close());
  b.down('flow.set', { flowId: id, state: 'on' });
  assert.equal(b.flows.views[0]?.state, 'off');
  b.down('welcome', { hubId: id });
  await Promise.resolve();
  assert.deepEqual(
    b.of('flow.state').map((d) => [d.why, d.on]),
    [['switched', false]],
  );
  b.down('flow.set', { flowId: id, state: 'off' });
  b.down('flow.set', { flowId: id, state: 'on' });
  assert.equal(b.flows.views[0]?.state, 'watching', '서버가 받은 뒤에는 웹이 켤 수 있다');
  b.down('flow.set', { flowId: id, state: 'gone' });
  assert.deepEqual(b.flows.ids, []);
});

test('한 컴퓨터에서 다섯 개까지이고 지우면 서버도 지우게 알린다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  for (let i = 0; i < 5; i++) await a.tool({ ...SAVE, name: `쪽지 ${i}` });
  assert.equal((await a.tool({ ...SAVE, name: '쪽지 6' })).code, 'too_many');
  const id = a.flows.ids[0] as string;
  assert.equal((await a.tool({ step: 'stop', flow_id: id })).state, 'gone');
  assert.deepEqual(
    [a.of('flow.state').at(-1)?.flowId, a.of('flow.state').at(-1)?.state],
    [id, 'gone'],
  );
  assert.equal((await a.tool({ step: 'stop', flow_id: id })).code, 'not_found');
});

test('새것이 깨운 차례에는 읽기 도구만 보이고, 다른 것은 불러도 하지 않는다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  const tools = new PcTools({} as LocalScripts, {} as never, a.flows);
  assert.deepEqual(
    tools
      .list('arrive')
      .map((x) => x.name)
      .sort(),
    ['pc_api_call', 'pc_flow', 'pc_status'],
  );
  assert.ok(tools.list(null).length > 8);
  for (const { name } of tools.list(null).filter((x) => !tools.list('arrive').includes(x)))
    assert.match(JSON.stringify(await tools.call(TASK, name, {}, 'arrive')), /read_only/, name);
  for (const step of ['save', 'stop', 'other'])
    assert.equal((await a.tool({ ...SAVE, step }, 'arrive')).code, 'read_only', step);
  assert.deepEqual((await a.tool({ step: 'list' }, 'arrive')).flows, []);
  // 읽은 글을 다른 사이트의 읽기 API에 실어 보내지 못한다: 자동화를 켜 둔 사이트만
  const call = { site: 'https://other.test/', api: '찾기', args: { q: '읽은 글' } };
  assert.match(JSON.stringify(await tools.call(TASK, 'pc_api_call', call, 'arrive')), /read_only/);
});

test('지켜보던 상대의 말이 깨운 차례에는 읽기 · 답 쓰기 · 그만 보기만 있다', async (t) => {
  const a = app();
  t.after(() => a.flows.close());
  const tools = new PcTools({} as LocalScripts, {} as never, a.flows);
  const left = tools.list('reply').map((x) => x.name);
  assert.deepEqual(left.sort(), ['pc_answer', 'pc_watch_read', 'pc_watch_stop']);
  for (const { name } of tools.list(null).filter((x) => !left.includes(x.name)))
    assert.match(JSON.stringify(await tools.call(TASK, name, {}, 'reply')), /read_only/, name);
});
