import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 일이 끝나거나 멈추면 그 일이 맡긴 스크립트도 멈춘다 (2026-12-24, docs/허브.md 4장).
// 앱의 연결은 서버 프로세스에만, 이벤트 처리는 에이전트 프로세스에만 있다: 서버를 둘 띄워 앱이 붙지 않은 쪽에서만
// 이벤트를 처리한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let worker: ApiClient;
let owner: TestUser;
let runner: string;
let hub: TestHub;
let hubId: string;
let hubToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as Json;
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

const drain = async () => {
  for (let i = 0; i < 200 && (await worker.service(OutboxWorker).tick()) > 0; i++);
};

const press = async (chatId: string, what: 'pause' | 'resume' | 'stop') => {
  const { version } = ok(await api.get(`/api/chats/${chatId}`, owner)).chat;
  return ok(await api.request('POST', `/api/chats/${chatId}/${what}`, owner, { version }));
};

const statusOf = async (id: string): Promise<string> =>
  ok(await api.get(`/api/hub-scripts/${id}`, owner)).status;

/** 사건이 적힐 때까지 (느린 컴퓨터에서도 되게 정한 시간만 기다리지 않는다) */
async function become(id: string, status: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if ((await statusOf(id)) === status) return;
    await new Promise((wake) => setTimeout(wake, 30));
  }
  assert.fail(`${status}가 되지 않았다: ${await statusOf(id)}`);
}

/** 이 대화의 일을 빌려 작업 토큰으로 스크립트를 맡긴다 */
async function working(message: string): Promise<{
  chatId: string;
  taskId: string;
  job: Json;
  run: () => Promise<{ ok: boolean; body: Json }>;
}> {
  const body = { requestId: randomUUID(), message };
  const chat = ok(await api.request('POST', '/api/chats', owner, body), 201);
  for (let round = 0; round < 20; round++) {
    const ask = { wait_seconds: 0, limit: 10, tools: ['claude'] };
    const jobs = ((await tool(runner, 'next_jobs', ask)).body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat.id);
    if (!mine) continue;
    const run = () =>
      tool(String(mine.run_token), 'hub_run', {
        hub_id: hubId,
        request_id: randomUUID(),
        wait_seconds: 0,
        script: {
          goal: '메일함 열기',
          scope: { hands: ['desktop'], apps: ['chrome'], sites: [] },
          steps: [{ kind: 'exact', hand: 'desktop', verb: 'open', args: { app: 'chrome' } }],
        },
      });
    return { chatId: chat.id, taskId: mine.task.id, job: mine, run };
  }
  throw new Error('빌린 일이 없다');
}

/** 앱이 받아 첫 단계를 시작했다 */
async function started(run: () => Promise<{ ok: boolean; body: Json }>): Promise<string> {
  const given = await run();
  assert.ok(given.ok, given.body.text);
  const id = String(given.body.id);
  assert.equal((await hub.next('script')).data.id, id);
  hub.send('event', { scriptId: id, kind: 'step.start', data: { step: 0, label: '열기' } });
  await become(id, 'running');
  return id;
}

before(async () => {
  [api, worker] = [await ApiClient.start(), await ApiClient.start()];
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const token = `sk-ant-oat01-${randomUUID()}`;
  ok(await api.request('PUT', '/api/ai/claude/token', owner, { token }));
  runner = (await api.runnerDevice(owner, 'script-task-runner')).token;
  hubToken = await TestHub.device(api, owner, 'stop 노트북');
  hub = await TestHub.ready(api, hubToken, { name: '멈추는 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '멈추는 노트북')?.id;
  const grant = { hand: 'desktop', target: 'chrome', mode: 'write' };
  ok(await api.request('POST', `/api/hubs/${hubId}/grants`, owner, grant), 201);
  await hub.next('grants');
});

after(async () => {
  hub.close();
  await worker.close();
  await api.close();
});

describe('일이 손을 놓으면 맡긴 스크립트도 멈춘다', () => {
  test('대화를 멈추면 이벤트가 다른 프로세스에서 처리돼도 앱이 바로 멈춘다', async () => {
    const { chatId, run } = await working('멈출 일');
    const [first, second] = [await started(run), await started(run)];
    await press(chatId, 'stop');
    await drain();
    assert.deepEqual([await statusOf(first), await statusOf(second)], ['stopped', 'stopped']);
    const told = [(await hub.next('stop')).data.id, (await hub.next('stop')).data.id];
    assert.deepEqual(told.sort(), [first, second].sort());
    const { summary, events } = ok(await api.get(`/api/hub-scripts/${first}`, owner));
    assert.match(summary, /함께 멈췄어요/);
    assert.deepEqual([events.at(-1).kind, events.at(-1).data], ['stop', { by: '대화' }]);
  });

  test('잠깐 멈춘 동안에는 새로 맡기지 못한다', async () => {
    const { chatId, run } = await working('잠깐 멈출 일');
    const id = await started(run);
    await press(chatId, 'pause');
    // 러너가 AI를 끌 때까지 몇 초는 앞의 토큰이 살아 있다
    const late = await run();
    assert.equal(late.ok, false);
    assert.match(late.body.text, /task_over/);
    await drain();
    assert.equal((await hub.next('stop')).data.id, id);
    assert.equal(await statusOf(id), 'stopped');
    await press(chatId, 'stop');
    await drain();
  });

  test('나눈 일을 기다리는 회차도 대화를 멈추면 맡긴 스크립트가 멈춘다. 기다리기만 할 때는 그대로 돈다', async () => {
    const { chatId, job, run } = await working('나눠 맡길 일');
    const id = await started(run);
    const token = String(job.run_token);
    const part = { request_id: randomUUID(), title: '부분', instruction: '해 줘' };
    const args = await DesignPlan.before(api, token, 'split', { subtasks: [part] });
    const split = await tool(token, 'split', args);
    assert.ok(split.ok, split.body.text);
    await drain();
    assert.equal(await statusOf(id), 'running');
    await press(chatId, 'pause');
    await drain();
    // 앞에서 멈춘 것도 다시 알린다
    while ((await hub.next('stop')).data.id !== id);
    assert.equal(await statusOf(id), 'stopped');
    await press(chatId, 'stop');
    await drain();
  });

  test('앱이 꺼진 사이 끝난 일의 스크립트는 다시 붙으면 멈춤으로 온다. 다시 돌라고 보내지 않는다', async () => {
    const { taskId, run } = await working('꺼진 사이 끝날 일');
    const id = await started(run);
    hub.close();
    await hub.closed();
    const result = { status: 'done', result: { text: '했어요' } };
    const done = { task_id: taskId, request_id: randomUUID(), ...result };
    assert.ok((await tool(runner, 'submit_result', done)).ok);
    // 이벤트보다 앱이 먼저 붙어도 같다
    hub = await TestHub.ready(api, hubToken, { name: '멈추는 노트북' });
    assert.equal((await hub.next('stop')).data.id, id);
    await assert.rejects(hub.next('script', 300), /받지 못했다/);
    assert.equal(await statusOf(id), 'stopped');
    await drain();
  });

  test('일하는 중에 끊겼다 붙으면 시작한 것은 local로, 시작하지 않은 것은 그대로 다시 온다', async () => {
    const { chatId, run } = await working('끊겼다 이어질 일');
    const going = await started(run);
    const waiting = String((await run()).body.id);
    await hub.next('script');
    hub.close();
    await hub.closed();
    hub = await TestHub.ready(api, hubToken, { name: '멈추는 노트북' });
    const again = [(await hub.next('script')).data, (await hub.next('script')).data];
    // 앱이 다시 켜졌으면 local은 돌리지 않고 끝을 알린다: 첫 단계부터 두 번 하지 않는다
    assert.deepEqual(
      again.map((s) => [s.id, s.local === true]),
      [
        [going, true],
        [waiting, false],
      ],
    );
    assert.deepEqual([await statusOf(going), await statusOf(waiting)], ['running', 'sent']);
    await press(chatId, 'stop');
    await drain();
  });
});
