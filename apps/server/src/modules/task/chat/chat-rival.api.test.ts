import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 같은 일을 둘에게 맡기고 하나 고르기 (O4b 2026-12-23, docs/허브.md 5t): 후보마다 세션의 같은 커밋에서 갈라진 사본에서
// 같은 지시로 하고, 사람이 고른 것만 합친다. 고르지 않은 것은 브랜치만 남기고 폴더를 치운다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const BASE = 'a'.repeat(40);
const SOURCE = '/Users/me/code/rivals';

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
  runner = await TestHub.device(api, owner, '후보 노트북');
  hub = await TestHub.ready(api, runner, { name: '후보 노트북', parts: true });
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '후보 노트북')?.id;
  const worker = api.service(OutboxWorker);
  ticking = setInterval(() => {
    const tick = worker.tick().finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  ok(
    await post(`/api/hubs/${hubId}/grants`, {
      hand: 'files',
      target: '/Users/me/code',
      mode: 'write',
    }),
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
const lastTurn = async (chatId: string): Promise<Json> =>
  (ok(await api.get(`/api/chats/${chatId}`, owner)).turns as Json[]).at(-1) as Json;
const boardState = async (chatId: string): Promise<string | undefined> =>
  (ok(await api.get('/api/chats', owner)).chats as Json[]).find((c) => c.id === chatId)?.state;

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

describe('후보 여럿에게 맡기기 (rivals)', () => {
  test('같은 곳에서 갈라져 같은 지시로 하고, 고른 것만 합치고 나머지는 치운다', async () => {
    const { chatId, made, jobs } = await rivals('둘');
    const [a, b] = jobs as [Json, Json];
    assert.ok(made[0]?.parent && made[0].parent === made[1]?.parent, '세션의 사본에서 갈라진다');
    assert.notEqual(made[0]?.branch, made[1]?.branch);
    assert.equal(a.task.instruction, b.task.instruction);
    assert.deepEqual(
      jobs.map((j) => j.task.payload.runtime.model),
      ['opus', 'haiku'],
    );
    assert.equal(a.task.payload.rival.count, 2);
    assert.match(JSON.stringify(a.task.payload.rival.history), /둘/, '앞 대화를 함께 받는다');
    assert.equal((await lastTurn(chatId)).rivals, true);
    assert.equal(await boardState(chatId), 'working');

    // 고르기 전에는 아무것도 합치지 않고 새 말도 받지 않는다
    await tool('submit_result', {
      task_id: a.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '색인을 넣었어요\n\n테스트: 42개 통과' },
    });
    await submit(b.task.id);
    await settled();
    await assert.rejects(hub.next('workspace.gather', 200));
    await until(async () => (await boardState(chatId)) === 'asking', '답을 기다림');
    const blocked = await send(chatId);
    assert.deepEqual([blocked.status, blocked.json().reason], [409, 'pick_first']);
    const seen = await look(chatId);
    assert.deepEqual([seen.open, seen.decided, seen.rivals.length], [true, false, 2]);
    assert.equal(seen.rivals[0].tests, '42개 통과');
    assert.equal(seen.rivals[1].tests, null);
    assert.ok(seen.rivals.every((r: Json) => r.status === 'done' && r.copy && r.branch));

    ok(await pick(chatId, a.task.id, seen.version));
    const ask = (await hub.next('workspace.gather')).data;
    assert.equal(ask.workspaceId, a.task.payload.part.id);
    const close = (await hub.next('workspace.close')).data;
    assert.deepEqual(close, { workspaceId: b.task.payload.part.id });
    ok(await pick(chatId, a.task.id, seen.version), 200);
    const other = await pick(chatId, b.task.id, seen.version);
    assert.deepEqual([other.status, other.json().reason], [409, 'already_picked']);
    answer(ask, 'merged');
    answer(close, 'passed');
    const done = await until(async () => {
      const turn = await lastTurn(chatId);
      return turn.status === 'done' && turn;
    }, '회차 끝');
    const text = JSON.stringify(done);
    assert.match(text, /색인을 넣었어요/);
    assert.ok(text.includes(b.task.payload.copy.branch), '남은 브랜치를 알린다');
    const last = await until(async () => {
      const seen = await look(chatId);
      return seen.rivals[1].merge === 'passed' && seen;
    }, '치움');
    assert.deepEqual([last.open, last.picked], [false, a.task.id]);
    assert.deepEqual(
      last.rivals.map((r: Json) => r.merge),
      ['merged', 'passed'],
    );
    await assert.rejects(hub.next('workspace.gather', 200), '한 번만 합친다');
    ok(await send(chatId), 201);
    const [next] = await leased('이어서');
    await submit(next?.task.id);
  });

  test('하나가 먼저 끝나면 고를 수 있고 나머지는 멈춘다. 끊긴 동안의 청은 다시 붙으면 온다', async () => {
    const { chatId, jobs } = await rivals('먼저');
    const [a, b] = jobs as [Json, Json];
    const early = await pick(chatId, b.task.id, (await look(chatId)).version);
    assert.deepEqual([early.status, early.json().reason], [422, 'rival_not_done']);
    await submit(b.task.id);
    const { version } = await until(async () => {
      const seen = await look(chatId);
      return seen.rivals[1].status === 'done' && seen;
    }, '하나 끝');
    ok(await pick(chatId, b.task.id, version));
    assert.equal((await look(chatId)).rivals[0].status, 'cancelled');
    await hub.next('workspace.gather');
    await hub.next('workspace.close');
    hub.close();
    await settled();
    hub = await TestHub.ready(api, runner, { name: '후보 노트북', parts: true });
    const ask = (await hub.next('workspace.gather')).data;
    const close = (await hub.next('workspace.close')).data;
    assert.equal(close.workspaceId, a.task.payload.part.id);
    // 비밀 파일이 남아 폴더를 지우지 않아도 회차는 끝난다
    answer(close, 'left');
    answer(ask, 'conflict', ['src/a.ts']);
    const done = await until(async () => {
      const turn = await lastTurn(chatId);
      return turn.status === 'done' && turn;
    }, '회차 끝');
    assert.match(JSON.stringify(done), /합치지 못한 브랜치.*src\/a\.ts/);
    // 회차는 고른 후보의 답만 기다린다. 이 테스트의 tick은 겹쳐 돌아 치움이 뒤에 적힐 수 있다
    await until(async () => (await look(chatId)).rivals[0].merge === 'passed', '치움');
    // 회차가 끝나면 O4a와 같이 그 사이 직접 합쳤는지 확인한다
    const check = (await hub.next('workspace.gather')).data;
    assert.deepEqual([check.workspaceId, check.check], [ask.workspaceId, true]);
    answer(check, 'conflict', ['src/a.ts']);
  });

  test('모두 쓰지 않거나 모두 실패하면 합치지 않고 사본을 치운다', async () => {
    const none = await rivals('없음');
    for (const j of none.jobs) await submit(j.task.id);
    await settled();
    ok(await pick(none.chatId, null, (await look(none.chatId)).version));
    for (const _ of none.jobs) answer((await hub.next('workspace.close')).data, 'passed');
    assert.equal((await lastTurn(none.chatId)).status, 'done');
    const seen = await look(none.chatId);
    assert.deepEqual([seen.decided, seen.picked], [true, null]);

    const failed = await rivals('실패');
    for (const j of failed.jobs) await submit(j.task.id, 'failed');
    await until(async () => (await lastTurn(failed.chatId)).status === 'failed', '회차 실패');
    for (const _ of failed.jobs) answer((await hub.next('workspace.close')).data, 'passed');
    await assert.rejects(hub.next('workspace.gather', 200));
  });

  test('회차를 멈추면 후보도 멈추고 사본을 치운다', async () => {
    const { chatId, jobs } = await rivals('멈춤');
    const { taskId, version } = await look(chatId);
    ok(await post(`/api/tasks/${taskId}/cancel`, { version }));
    for (const _ of jobs) answer((await hub.next('workspace.close')).data, 'passed');
    await until(
      async () => (await look(chatId)).rivals.every((r: Json) => r.status === 'cancelled'),
      '후보 멈춤',
    );
  });

  test('새 세션도 후보에게 맡긴다: 세션의 사본이 준비된 뒤에 갈라진다', async () => {
    const body = { requestId: randomUUID(), message: '새로', target: hubId, workDir: SOURCE };
    const chat = ok(await post('/api/chats', { ...body, copy: {}, rivals: TWO }), 201);
    const into = '/Users/me/Moida/rivals/새로';
    const first = await make(into);
    assert.equal(first.parent ?? null, null);
    const made = [await make(`${into}-1`), await make(`${into}-2`)];
    assert.ok(made.every((m) => m.parent === first.workspaceId || m.parent));
    const jobs = await leased('후보 빌리기', 2);
    assert.equal(jobs.length, 2);
    for (const j of jobs) await submit(j.task.id);
    await settled();
    ok(await pick(chat.id, jobs[0]?.task.id, (await look(chat.id, 1)).version, 1));
    answer((await hub.next('workspace.gather')).data, 'none');
    answer((await hub.next('workspace.close')).data, 'passed');
    await until(async () => (await lastTurn(chat.id)).status === 'done', '회차 끝');

    // 세션의 사본을 만들지 못하면 후보도 없고 회차는 실패한다
    const lost = ok(
      await post('/api/chats', { ...body, requestId: randomUUID(), copy: {}, rivals: TWO }),
      201,
    );
    await make(into, '디스크가 가득 찼어요');
    await until(async () => (await lastTurn(lost.id)).status === 'failed', '회차 실패');
    assert.match(JSON.stringify(await lastTurn(lost.id)), /디스크가 가득 찼어요/);
  });

  test('맡길 수 없는 때: 사본이 아닐 때 · 같은 후보 · 없는 엔진 · 하나뿐 · 권한', async () => {
    const plain = { requestId: randomUUID(), message: '원본', target: hubId, workDir: SOURCE };
    const reasonOf = (res: ApiResult) => [res.status, res.json().reason];
    assert.deepEqual(reasonOf(await post('/api/chats', { ...plain, rivals: TWO })), [
      422,
      'rivals_need_copy',
    ]);
    const { chatId, turn } = await session('막기');
    await submit(turn.task.id);
    await settled();
    // 등급 이름도 그 엔진의 모델로 풀어 견준다
    const same = [
      { engine: 'claude', model: 'best' },
      { engine: 'claude', model: 'opus' },
    ];
    assert.deepEqual(reasonOf(await send(chatId, { rivals: same })), [422, 'rivals_same']);
    const missing = [{ engine: 'claude' }, { engine: 'codex' }];
    assert.deepEqual(reasonOf(await send(chatId, { rivals: missing })), [422, 'engine_missing']);
    assert.equal((await send(chatId, { rivals: [{ engine: 'claude' }] })).status, 400);
    assert.equal((await api.get(`/api/chats/${chatId}/rivals/1`, owner)).status, 404);
    const path = `/api/chats/${chatId}/rivals/1/pick`;
    assert.equal((await post(path, { taskId: null, version: 1 }, TestUser.visitor)).status, 403);
    assert.equal((await post(path, { version: 1 })).status, 400);
  });
});
