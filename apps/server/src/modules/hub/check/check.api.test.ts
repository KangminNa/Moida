import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 후보마다 같은 테스트 (O4c 2026-12-23, docs/허브.md 5u): 후보가 모두 끝나면 사람이 정한 명령을 후보의 사본마다 앱에 보낸다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const BASE = 'a'.repeat(40);
const SOURCE = '/Users/me/code/checks';

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let hubId: string;
let runner: string;
let ticking: NodeJS.Timeout;
const ticks = new Set<Promise<unknown>>();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const post = (path: string, body: Json = {}, who: TestUser = owner) =>
  api.request('POST', path, who, body);

async function tool(name: string, args: Json, token = runner): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  const { result } = res.json() as Json;
  assert.ok(result, res.text);
  return result.isError
    ? { failed: JSON.parse(result.content[0]?.text ?? '{}') }
    : result.structuredContent;
}

const lease = async (limit = 10): Promise<Json[]> =>
  (await tool('next_jobs', { tools: ['claude'], wait_seconds: 0, limit })).jobs;

async function until<T>(
  read: () => Promise<T | null | undefined | false>,
  what: string,
): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const got = await read();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}이(가) 되지 않았다`);
}

const leased = (what: string, n = 1): Promise<Json[]> => {
  const got: Json[] = [];
  return until(async () => {
    got.push(...(await lease()));
    return got.length >= n && got;
  }, what);
};

/** 이벤트가 다 처리될 만큼 기다린다 (일어나지 않아야 할 것을 볼 때) */
const settled = () => new Promise((r) => setTimeout(r, 400));

/** 앱이 사본을 만들었다고(또는 만들지 못했다고) 답한다 */
async function make(path: string, error: string | null = null): Promise<Json> {
  const { data } = await hub.next('workspace.make');
  hub.send('workspace.state', {
    workspaceId: data.workspaceId,
    re: null,
    state: error === null ? 'ready' : 'failed',
    path: error === null ? path : null,
    base: BASE,
    error,
    refused: null,
  });
  return data;
}

/** 앱이 합치기의 결과를 답한다. 합쳤으면 사본을 치웠다고 */
function answer(ask: Json, state: string, files: string[] = []): void {
  const gone = ['merged', 'none', 'passed'].includes(state);
  hub.send('workspace.state', {
    workspaceId: ask.workspaceId,
    re: null,
    state: gone ? 'removed' : 'ready',
    path: gone ? null : '/Users/me/Moida/rivals/남음',
    base: gone ? null : BASE,
    error: null,
    refused: null,
    merge: { state, files },
  });
}

const submit = (taskId: string, status = 'done') =>
  tool('submit_result', {
    task_id: taskId,
    request_id: randomUUID(),
    status,
    ...(status === 'done' ? { result: { text: '했어요' } } : { error: '못 했어요' }),
  });

/** 사본에서 도는 새 세션. 첫 회차를 빌린 채로 */
async function session(name: string): Promise<{ chatId: string; into: string; turn: Json }> {
  const body = { requestId: randomUUID(), message: name, target: hubId, workDir: SOURCE, copy: {} };
  const chat = ok(await post('/api/chats', body), 201);
  const into = `/Users/me/Moida/rivals/${name}`;
  await make(into);
  const [turn] = await leased('회차 빌리기');
  assert.ok(turn);
  return { chatId: chat.id, into, turn };
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  runner = await TestHub.device(api, owner, '테스트 노트북');
  hub = await TestHub.ready(api, runner, { name: '테스트 노트북', parts: true, checks: true });
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '테스트 노트북')?.id;
  const worker = api.service(OutboxWorker);
  ticking = setInterval(() => {
    const tick = worker.tick().finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  for (const hand of ['files', 'shell'])
    ok(
      await post(`/api/hubs/${hubId}/grants`, { hand, target: '/Users/me/code', mode: 'write' }),
      201,
    );
});

after(async () => {
  clearInterval(ticking);
  hub.close();
  await Promise.all(ticks);
  return api.close();
});

const TWO = [
  { engine: 'claude', model: 'opus' },
  { engine: 'claude', model: 'haiku' },
];
const send = async (chatId: string, more: Json = {}): Promise<ApiResult> =>
  post(`/api/chats/${chatId}/messages`, {
    requestId: randomUUID(),
    message: '검색을 빠르게 한다',
    version: ok(await api.get(`/api/chats/${chatId}`, owner)).chat.version,
    ...more,
  });
const look = async (chatId: string, turn = 2): Promise<Json> =>
  ok(await api.get(`/api/chats/${chatId}/rivals/${turn}`, owner));
const pick = (chatId: string, taskId: string | null, version: number, turn = 2) =>
  post(`/api/chats/${chatId}/rivals/${turn}/pick`, { taskId, version });
/** 첫 회차를 끝낸 세션이 둘째 회차를 후보 둘에게 맡기고, 둘 다 빌린 채로 */
async function rivals(name: string): Promise<{ chatId: string; made: Json[]; jobs: Json[] }> {
  const { chatId, into, turn } = await session(name);
  await submit(turn.task.id);
  await settled();
  ok(await send(chatId, { rivals: TWO }), 201);
  const made = [await make(`${into}-1`), await make(`${into}-2`)];
  const jobs = await leased('후보 빌리기', 2);
  // 후보의 차례(맡긴 차례)로
  const order = (await look(chatId)).rivals.map((r: Json) => r.taskId);
  jobs.sort((a, b) => order.indexOf(a.task.id) - order.indexOf(b.task.id));
  return { chatId, made, jobs };
}

/** 앱의 check.state */
function report(ask: Json, state: string, more: Json = {}): void {
  const blank = { commit: null, exit: null, ms: null, tail: null, testFiles: null, error: null };
  hub.send('check.state', { checkId: ask.checkId, state, ...blank, ...more });
}
const HEAD = 'b'.repeat(40);
const END = { commit: HEAD, ms: 1200, testFiles: 0 };
const pass = (ask: Json) => report(ask, 'passed', { ...END, exit: 0, tail: '3 passed' });
const fail = (ask: Json) => report(ask, 'failed', { ...END, exit: 1, tail: '1 failed' });
const nextCheck = async (ms?: number): Promise<Json> =>
  (await hub.next('workspace.check', ms)).data;

const setCommand = async (test: string): Promise<void> => {
  const path = `/api/hubs/${hubId}/check-command`;
  const { version } = ok(await api.get(`${path}?dir=${SOURCE}`, owner));
  const body = { dir: SOURCE, prepare: test && 'pnpm install', test, version };
  ok(await api.request('PUT', path, owner, body));
};
const recheck = (chatId: string) => post(`/api/chats/${chatId}/rivals/2/check`);
/** 사본의 마지막 테스트. 끝난 것이면 앱이 지금 커밋을 답한다 */
async function seen(id: string, live: Json | null = null): Promise<Json> {
  const reading = api.get(`/api/workspaces/${id}/check`, owner);
  if (live) {
    const { id: re } = await hub.next('repo.look');
    const repo = { git: true, reason: null, branch: 'x', branches: [], changed: 0, ahead: 1 };
    hub.send('repo.state', { re, ...repo, ...live });
  }
  return ok(await reading);
}
const stateOf = async (id: string, state: string): Promise<Json> =>
  until(async () => {
    const [row] = await api.service(Database).sql<Json[]>`
      SELECT * FROM hub.checks WHERE workspace_id = ${id} ORDER BY id DESC LIMIT 1`;
    return row?.state === state && row;
  }, `${state} 상태`);

/** 후보 둘이 다 끝난 회차 */
async function finished(name: string): Promise<{ chatId: string; ids: string[]; jobs: Json[] }> {
  const { chatId, jobs } = await rivals(name);
  for (const j of jobs) await submit(j.task.id);
  return { chatId, jobs, ids: jobs.map((j) => j.task.payload.part.id) };
}
/** 모두 쓰지 않고 닫는다 */
async function close(chatId: string): Promise<void> {
  ok(await pick(chatId, null, (await look(chatId)).version));
  for (let i = 0; i < 2; i += 1) answer((await hub.next('workspace.close')).data, 'passed');
}

describe('후보마다 같은 테스트', () => {
  test('명령을 정하지 않았으면 돌리지 않고, 다시 돌리기는 422', async () => {
    const { chatId, ids } = await finished('없음');
    await settled();
    await assert.rejects(nextCheck(100));
    const res = await recheck(chatId);
    assert.deepEqual([res.status, res.json().reason], [422, 'check_unset']);
    assert.deepEqual(await seen(ids[0] as string), { last: null, baseline: null, stale: null });
    await close(chatId);
  });

  test('후보가 모두 끝난 뒤에 똑같이 돌리고, 모두 통과하면 시작한 상태에서는 돌리지 않는다', async () => {
    await setCommand('pnpm test');
    const { chatId, jobs } = await rivals('통과');
    await submit(jobs[0]?.task.id);
    await settled();
    const early = await recheck(chatId);
    assert.deepEqual([early.status, early.json().reason], [409, 'rivals_running']);
    await assert.rejects(nextCheck(100), '하나가 끝난 것으로는 돌리지 않는다');
    await submit(jobs[1]?.task.id);
    const asks = [await nextCheck(), await nextCheck()];
    const ids = jobs.map((j) => j.task.payload.part.id);
    assert.deepEqual(asks.map((a) => a.workspaceId).sort(), [...ids].sort());
    for (const a of asks)
      assert.deepEqual(
        [a.prepare, a.test],
        [
          ['pnpm', 'install'],
          ['pnpm', 'test'],
        ],
      );
    const one = asks[0] as Json;
    report(one, 'testing', { commit: HEAD, testFiles: 2 });
    await stateOf(one.workspaceId, 'testing');
    for (const a of asks) pass(a);
    await stateOf(asks[1]?.workspaceId, 'passed');
    await assert.rejects(nextCheck(200));
    const view = await seen(one.workspaceId, { head: HEAD });
    assert.deepEqual([view.last.state, view.last.exit, view.last.tail], ['passed', 0, '3 passed']);
    assert.deepEqual([view.baseline, view.stale], [null, false]);
    assert.equal((await seen(one.workspaceId, { head: 'c'.repeat(40) })).stale, true);
    assert.equal((await seen(one.workspaceId, { head: HEAD, changed: 1 })).stale, true);
    // 끝난 뒤에 온 늦은 보고는 버린다
    fail(one);
    await settled();
    assert.equal((await seen(one.workspaceId, { head: HEAD })).last.state, 'passed');
    await close(chatId);
    assert.equal((await recheck(chatId)).json().reason, 'already_picked');
  });

  test('실패가 있으면 시작한 상태에서도 한 번. 모두 다시 돌리면 앞의 것을 멈춘다', async () => {
    const { chatId, ids, jobs } = await finished('실패');
    const asks = [await nextCheck(), await nextCheck()];
    pass(asks[0] as Json);
    fail(asks[1] as Json);
    const base = await nextCheck();
    assert.equal(base.workspaceId, jobs[0]?.task.payload.part.parentId);
    fail(base);
    await stateOf(base.workspaceId, 'failed');
    const view = await seen(asks[1]?.workspaceId, { head: HEAD });
    assert.deepEqual([view.last.state, view.baseline.state], ['failed', 'failed']);

    ok(await recheck(chatId));
    const again = [await nextCheck(), await nextCheck()];
    ok(await recheck(chatId));
    const stop = (await hub.next('check.stop')).data;
    assert.deepEqual([...stop.checkIds].sort(), again.map((a) => a.checkId).sort());
    const last = [await nextCheck(), await nextCheck()];
    assert.deepEqual(last.map((a) => a.workspaceId).sort(), [...ids].sort());
    // 도는 중에 끊겼다 붙으면 끝나지 않은 것만 다시 받는다
    pass(last[0] as Json);
    await stateOf(last[0]?.workspaceId, 'passed');
    hub.close();
    await settled();
    assert.equal((await recheck(chatId)).json().reason, 'offline');
    hub = await TestHub.ready(api, runner, { name: '테스트 노트북', parts: true, checks: true });
    // 요즘 멈춘 것도 다시 알린다: 끊긴 사이에 멈췄으면 앱이 듣지 못했다
    const old = (await hub.next('check.stop')).data.checkIds as string[];
    assert.ok(again.every((a) => old.includes(a.checkId)));
    assert.equal((await nextCheck()).checkId, last[1]?.checkId);
    await close(chatId);
    assert.deepEqual((await hub.next('check.stop')).data.checkIds, [last[1]?.checkId]);
    assert.equal((await stateOf(last[1]?.workspaceId, 'stopped')).state, 'stopped');
  });

  test('테스트가 도는 사본에는 저장 · 커밋하지 않고, 하나를 고르면 남은 테스트를 멈춘다', async () => {
    const { chatId, jobs } = await finished('고름');
    const asks = [await nextCheck(), await nextCheck()];
    const going = asks[0] as Json;
    report(going, 'testing', { commit: HEAD, testFiles: 0 });
    await stateOf(going.workspaceId, 'testing');
    const dir = jobs.find((j) => j.task.payload.part.id === going.workspaceId)?.task.payload
      .workDir;
    const file = { dir, path: 'a.ts', sha: 'a'.repeat(64), text: '1' };
    const saved = await api.request('PUT', `/api/hubs/${hubId}/file`, owner, file);
    assert.deepEqual([saved.status, saved.json().reason], [409, 'checking'], saved.text);
    const chosen = jobs[0] as Json;
    ok(await pick(chatId, chosen.task.id, (await look(chatId)).version));
    assert.equal((await hub.next('check.stop')).data.checkIds.length, 2);
    answer((await hub.next('workspace.gather')).data, 'merged');
    answer((await hub.next('workspace.close')).data, 'passed');
    report(going, 'stopped');
    await settled();
    await assert.rejects(nextCheck(100), '멈춘 뒤에는 시작한 상태에서도 돌리지 않는다');
  });

  test('테스트를 모르는 옛 앱이면 돌리지 못함으로 끝낸다', async () => {
    hub.close();
    await settled();
    hub = await TestHub.ready(api, runner, { name: '테스트 노트북', parts: true });
    const { chatId, ids } = await finished('옛앱');
    const row = await stateOf(ids[0] as string, 'broken');
    assert.match(row.error, /오래돼/);
    await close(chatId);
  });

  test('다른 컴퓨터는 남의 테스트를 끝내지 못하고, 방문자는 읽지 못한다', async () => {
    hub.close();
    await settled();
    hub = await TestHub.ready(api, runner, { name: '테스트 노트북', parts: true, checks: true });
    const { chatId, ids } = await finished('남');
    const ask = await nextCheck();
    await nextCheck();
    const other = await TestHub.ready(api, await TestHub.device(api, owner, '남의 노트북'), {
      name: '남의 노트북',
    });
    const blank = { commit: null, exit: 0, ms: 1, tail: null, testFiles: null, error: null };
    other.send('check.state', { checkId: ask.checkId, state: 'passed', ...blank });
    assert.ok((await other.next('error')).data);
    other.close();
    await stateOf(ask.workspaceId, 'waiting');
    assert.equal((await api.get(`/api/workspaces/${ids[0]}/check`)).status, 403);
    assert.equal((await api.request('POST', `/api/chats/${chatId}/rivals/2/check`)).status, 403);
    await close(chatId);
  });
});
