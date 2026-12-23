import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 나눠 맡기기 (O4a 2026-12-23, docs/허브.md 5s): 사본에서 도는 세션이 일을 나누면 일마다 사본 하나에서 나란히 돌고,
// 끝나면 앱이 세션의 사본에 합친 뒤에 Moda가 깨어난다. 한 폴더에서는 한 번에 하나만 돈다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const BASE = 'a'.repeat(40);
const SOURCE = '/Users/me/code/parts';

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
  const gone = state === 'merged' || state === 'none';
  hub.send('workspace.state', {
    workspaceId: ask.workspaceId,
    re: null,
    state: gone ? 'removed' : 'ready',
    path: gone ? null : '/Users/me/Moida/parts/남음',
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
  const into = `/Users/me/Moida/parts/${name}`;
  await make(into);
  const [turn] = await leased('회차 빌리기');
  assert.ok(turn);
  return { chatId: chat.id, into, turn };
}

/** 나누고 기다린다. 나눈 일의 id를 맡긴 차례로 */
async function split(turn: Json, titles: string[], more: Json[] = []): Promise<Json> {
  const subtasks = titles.map((title, i) => ({
    request_id: randomUUID(),
    title,
    instruction: '맡은 부분을 고친다',
    ...more[i],
  }));
  return tool('split', { subtasks }, turn.run_token);
}

const kidsOf = async (chatId: string): Promise<Json[]> => {
  const { chats } = ok(await api.get('/api/chats', owner));
  return (chats as Json[]).find((c) => c.id === chatId)?.kids ?? [];
};

const resultsOf = (job: Json | undefined): Json[] => job?.subtask_results ?? [];

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  runner = await TestHub.device(api, owner, '나눔 노트북');
  hub = await TestHub.ready(api, runner, { name: '나눔 노트북', parts: true });
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '나눔 노트북')?.id;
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

describe('나눠 맡기기 (workspace.gather)', () => {
  test('나눈 일마다 사본에서 나란히 하고, 다 합친 뒤에 Moda를 깨운다', async () => {
    const { chatId, into, turn } = await session('둘');
    const made = await split(turn, ['화면', '서버']);
    assert.ok(!made.failed, JSON.stringify(made));
    assert.deepEqual(await lease(), [], '사본이 준비되기 전에는 빌려주지 않는다');
    const first = await make(`${into}-1`);
    const second = await make(`${into}-2`);
    assert.ok(first.parent && first.parent === second.parent, '세션의 사본에서 갈라진다');
    assert.notEqual(first.branch, second.branch);
    const jobs = await leased('나눈 일 빌리기', 2);
    assert.deepEqual(jobs.map((j) => j.task.payload.workDir).sort(), [`${into}-1`, `${into}-2`]);
    const [a, b] = jobs as [Json, Json];

    await submit(a.task.id);
    const askA = (await hub.next('workspace.gather')).data;
    assert.deepEqual(askA, {
      workspaceId: a.task.payload.part.id,
      parentId: first.parent,
      check: false,
    });
    answer(askA, 'merged');
    await until(
      async () => (await kidsOf(chatId)).some((k) => k.merge === 'merged'),
      '합친 것 보이기',
    );
    await submit(b.task.id);
    const askB = (await hub.next('workspace.gather')).data;
    await settled();
    assert.deepEqual(await lease(), [], '합치는 동안은 세션의 폴더에서 일하지 않는다');
    answer(askB, 'conflict', ['src/a.ts']);
    const [woken] = await leased('깨어난 회차');
    assert.equal(woken?.task.id, turn.task.id);
    const merges = resultsOf(woken).map((r) => r.merge);
    assert.deepEqual(merges.map((m) => m.state).sort(), ['conflict', 'merged']);
    const stuck = merges.find((m) => m.state === 'conflict');
    assert.deepEqual(stuck.files, ['src/a.ts']);
    assert.equal(stuck.branch, b.task.payload.copy.branch);

    // 세션이 일하는 중에는 다시 합치지 않고, 끝나면 Moda가 직접 합쳤는지 확인만 한다
    const again = `/api/tasks/${b.task.id}/gather`;
    const busy = await post(again);
    assert.deepEqual([busy.status, busy.json().reason], [409, 'workspace_busy']);
    await submit(turn.task.id);
    const check = (await hub.next('workspace.gather')).data;
    assert.deepEqual([check.workspaceId, check.check], [askB.workspaceId, true]);
    answer(check, 'conflict', ['src/a.ts']);
    const redo = await until(async () => {
      const res = await post(again);
      return res.status === 200 && res;
    }, '다시 합치기');
    ok(redo);
    const last = (await hub.next('workspace.gather')).data;
    assert.equal(last.check, false);
    answer(last, 'merged');
    await until(async () => (await kidsOf(chatId)).every((k) => k.merge === 'merged'), '모두 합침');
    const none = await post(again);
    assert.deepEqual([none.status, none.json().reason], [422, 'nothing_to_gather']);
    assert.equal((await post(again, {}, TestUser.visitor)).status, 403);
  });

  test('만들지 못한 사본의 일은 까닭과 함께 실패하고, 같은 폴더에서 하지 않는다', async () => {
    const { into, turn } = await session('실패');
    await split(turn, ['하나', '둘']);
    await make(`${into}-1`, '디스크가 가득 찼어요');
    const [woken] = await leased('먼저 깨어난 회차');
    assert.equal(woken?.task.id, turn.task.id);
    const failed = resultsOf(woken).find((r) => r.status === 'failed');
    assert.match(JSON.stringify(failed), /디스크가 가득 찼어요/);
    // 세션이 일하는 동안 끝난 일은 그 회차가 끝난 뒤에 합친다
    await make(`${into}-2`);
    const [part] = await leased('둘째 일');
    await submit(part?.task.id);
    await settled();
    const { copies } = { copies: ok(await api.get(`/api/hubs/${hubId}/workspaces`, owner)) };
    const row = (copies.workspaces as Json[]).find((w) => w.id === part?.task.payload.part.id);
    assert.equal(row?.merge, null, '세션이 일하는 동안에는 합치지 않는다');
    await submit(turn.task.id);
    const { data } = await hub.next('workspace.gather');
    assert.equal(data.workspaceId, part?.task.payload.part.id);

    // 답하기 전에 끊기면 다시 붙었을 때 같은 것을 다시 묻는다
    hub.close();
    await settled();
    hub = await TestHub.ready(api, runner, { name: '나눔 노트북', parts: true });
    const resent = await hub.next('workspace.gather');
    assert.deepEqual(resent.data, data);
    answer(data, 'none');
  });

  test('앞 단계를 기다리는 일은 앞의 것을 합친 뒤에 갈라진다', async () => {
    const { into, turn } = await session('차례');
    const firstId = randomUUID();
    const made = await split(
      turn,
      ['먼저', '나중'],
      [{ request_id: firstId }, { after: [firstId] }],
    );
    assert.ok(!made.failed, JSON.stringify(made));
    await make(`${into}-1`);
    const [first] = await leased('먼저 할 일');
    await submit(first?.task.id);
    const ask = (await hub.next('workspace.gather')).data;
    await settled();
    assert.deepEqual(await lease(), []);
    answer(ask, 'merged');
    const next = await make(`${into}-2`);
    assert.equal(next.parent, ask.parentId);
    const [later] = await leased('나중 할 일');
    assert.equal(later?.task.payload.workDir, `${into}-2`);
    await submit(later?.task.id);
    answer((await hub.next('workspace.gather')).data, 'merged');
    const [woken] = await leased('깨어난 회차');
    assert.equal(woken?.task.id, turn.task.id);
    await submit(turn.task.id);
  });

  test('원본 폴더의 세션은 사본 없이 한 번에 하나씩 한다', async () => {
    const body = { requestId: randomUUID(), message: '원본', target: hubId, workDir: SOURCE };
    ok(await post('/api/chats', body), 201);
    const [turn] = await leased('회차 빌리기');
    const made = await split(turn as Json, ['하나', '둘']);
    assert.ok(!made.failed, JSON.stringify(made));
    const got = await leased('나눈 일');
    assert.equal(got.length, 1, '같은 폴더라 하나만');
    assert.equal(got[0]?.task.payload.part, undefined);
    await submit(got[0]?.task.id);
    const [other] = await leased('다음 일');
    assert.equal(other?.task.payload.workDir, SOURCE);
    await submit(other?.task.id);
    const [woken] = await leased('깨어난 회차');
    await submit(woken?.task.id);
  });

  test('둘 자리가 없으면 나누지 않는다', async () => {
    const { turn } = await session('가득');
    await api.service(Database).sql`
      INSERT INTO hub.workspaces (id, space_id, hub_id, chat_id, source, branch, path, base, state, created_at, updated_at)
      SELECT gen_random_uuid(), space_id, hub_id, chat_id, source, 'moida/' || n, '/tmp/' || n, base, 'ready', now(), now()
      FROM hub.workspaces, generate_series(1, 17) n
      WHERE id = (SELECT id FROM hub.workspaces ORDER BY created_at DESC LIMIT 1)`;
    const { failed } = await split(turn, ['하나', '둘', '셋']);
    assert.equal(failed?.reason, 'workspace_limit', JSON.stringify(failed));
  });
});
