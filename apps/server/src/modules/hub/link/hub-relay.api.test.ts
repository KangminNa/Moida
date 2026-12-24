import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 앱의 연결은 서버 프로세스에만, 이벤트 처리는 에이전트(worker) 프로세스에만 있다 (2026-12-23).
// 서버를 둘 띄워 앱이 붙지 않은 쪽에서만 이벤트를 처리해도 앱이 할 일을 받는지 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let worker: ApiClient;
let owner: TestUser;
let hub: TestHub;
let hubId: string;
let ticking: NodeJS.Timeout;
const ticks = new Set<Promise<unknown>>();

const open = async (more: Json = {}): Promise<Json> => {
  const place = { target: hubId, workDir: '/Users/me/code/app', copy: {} };
  const body = { requestId: randomUUID(), message: '고쳐 줘', ...place, ...more };
  const opened = await api.request('POST', '/api/chats', owner, body);
  assert.equal(opened.status, 201, opened.text);
  return opened.json();
};

/** 만든 사본의 자리 (사본의 id마다) */
const made = new Map<string, string>();

/** 앱이 사본을 만들었다고 답한다. 답이 적히기 전에 다시 온 같은 사본에는 앱처럼 같은 답을 한다 */
async function make(path: string): Promise<Json> {
  const { data } = await hub.next('workspace.make');
  const known = made.get(data.workspaceId);
  made.set(data.workspaceId, known ?? path);
  const ready = { state: 'ready', path: known ?? path, base: 'a'.repeat(40) };
  const reply = { workspaceId: data.workspaceId, re: null, error: null, refused: null };
  hub.send('workspace.state', { ...reply, ...ready });
  return known ? make(path) : data;
}

before(async () => {
  api = await ApiClient.start();
  worker = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const token = { token: `sk-ant-oat01-${randomUUID()}` };
  assert.equal((await api.request('PUT', '/api/ai/claude/token', owner, token)).status, 200);
  const app = await TestHub.device(api, owner, 'relay');
  hub = await TestHub.ready(api, app, { name: 'relay PC', parts: true });
  // 앱 안의 러너가 쓸 수 있는 엔진을 알린다
  const asked = { name: 'next_jobs', arguments: { tools: ['claude'], wait_seconds: 0 } };
  assert.equal((await api.mcp(app, 'tools/call', asked)).status, 200);
  // 이벤트는 앱이 붙지 않은 프로세스만 처리한다
  ticking = setInterval(() => {
    const tick = worker
      .service(OutboxWorker)
      .tick()
      .finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  const hubs = (await api.get('/api/hubs', owner)).json().hubs as { id: string; name: string }[];
  hubId = String(hubs.find((h) => h.name === 'relay PC')?.id);
  const grant = { hand: 'files', target: '/Users/me/code', mode: 'write' };
  await api.request('POST', `/api/hubs/${hubId}/grants`, owner, grant);
});
after(async () => {
  clearInterval(ticking);
  hub.close();
  await Promise.all(ticks);
  await worker.close();
  await api.close();
});

test('다른 프로세스가 처리한 이벤트의 할 일도 붙어 있는 앱이 바로 받는다', async () => {
  const opened = await open();
  assert.equal((await make('/Users/me/Moida/app/하나')).workspaceId, opened.copy.id);
});

test('후보 여럿도 다른 프로세스가 연다: 앱의 능력은 표에 있다 (O4b)', async () => {
  const rivals = [
    { engine: 'claude', model: 'opus' },
    { engine: 'claude', model: 'haiku' },
  ];
  const chat = await open({ rivals });
  const into = '/Users/me/Moida/app/둘';
  const first = await make(into);
  // 세션의 사본이 준비됐다는 이벤트를 앱이 붙지 않은 프로세스가 받아 후보의 사본을 청한다
  const [one, two] = [await make(`${into}-1`), await make(`${into}-2`)];
  assert.deepEqual([one.parent, two.parent], [first.workspaceId, first.workspaceId]);
  assert.notEqual(one.branch, two.branch);
  const seen = (await api.get(`/api/chats/${chat.id}/rivals/1`, owner)).json() as Json;
  assert.equal(seen.rivals.length, 2);
  assert.ok(seen.rivals.every((r: Json) => r.status === 'queued' && r.copy));
});
