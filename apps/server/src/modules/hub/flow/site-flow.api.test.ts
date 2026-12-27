import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 새것이 오면 도는 자동화 (2026-12-27, docs/허브.md 8p장): 세션에서 켜면 스케줄이 생기고, 앱이 새것의 수를 알리면
// 그 대화에 읽기만 하는 회차 하나가 들어가고, 앱과 웹의 켬 · 끔이 서로 맞는다. 읽은 글은 서버에 없다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let token: string;
let hub: TestHub;
const NAME = '쪽지 노트북';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(as: string, name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(as, 'tools/call', { name, arguments: args })).json() as Json;
  return json.result ?? json;
}

async function tool(name: string, args: Json): Promise<Json> {
  const result = await call(token, name, args);
  assert.ok(result.structuredContent && !result.isError, JSON.stringify(result));
  return result.structuredContent;
}

async function lease(chatId: string): Promise<Json> {
  for (let i = 0; i < 50; i++) {
    const { jobs } = await tool('next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const mine = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId);
    if (mine) return mine;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('일이 오지 않았다');
}

const submit = (taskId: string, status = 'done') =>
  tool('submit_result', {
    task_id: taskId,
    request_id: randomUUID(),
    status,
    ...(status === 'done' ? { result: { text: '할 일 1개' } } : { error: '읽지 못함' }),
  });

async function session(message: string): Promise<{ chatId: string; taskId: string }> {
  const chatId = String((await tool('ask_agent', { request_id: randomUUID(), message })).id);
  return { chatId, taskId: String((await lease(chatId)).task.id) };
}

const flowOf = (taskId: string, over: Json = {}): Json => ({
  flowId: randomUUID(),
  taskId,
  site: 'mail.example.com',
  name: '사내 쪽지',
  api: '쪽지 목록',
  key: 'items[].id',
  everyMinutes: 5,
  instruction: '쪽지와 링크된 게시글을 읽고 할 일을 정리해줘',
  why: 'saved',
  on: true,
  state: 'watching',
  reason: null,
  ...over,
});

async function state(report: Json): Promise<string> {
  hub.send('flow.state', report);
  const { data } = await hub.next('flow.set');
  assert.equal(data.flowId, report.flowId);
  return data.state;
}

/** 회차가 열릴 때까지 앱처럼 다시 묻는다 */
async function arrived(flowId: string, batch: string, more: Json = {}): Promise<Json> {
  for (let i = 0; i < 40; i++) {
    hub.send('flow.new', { flowId, batch, count: 3, missed: false, ...more });
    const { data } = await hub.next('flow.turn');
    assert.equal(data.batch, batch);
    if (data.state !== 'busy') return data;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('회차가 열리지 않았다');
}

const scheduleOf = async (flowId: string): Promise<Json | undefined> =>
  (ok(await api.get('/api/schedules', owner)).schedules as Json[]).find((s) => s.flowId === flowId);

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await api.service(OutboxWorker).tick()) > 0; i++);
}

const flows = async (): Promise<Json[]> => ok(await api.get('/api/site-flows', owner)).flows;

const edit = (s: Json, over: Json): Promise<ApiResult> =>
  api.request('PATCH', `/api/schedules/${s.id}`, owner, { ...s, ...over });

const notice = async (title: string): Promise<Json | undefined> =>
  (ok(await api.get('/api/notifications', owner)).notifications as Json[]).find((n) =>
    String(n.title).includes(title),
  );

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const key = { token: `sk-ant-oat01-${randomUUID()}` };
  ok(await api.request('PUT', '/api/ai/claude/token', owner, key));
  token = await TestHub.device(api, owner, NAME);
  hub = await TestHub.ready(api, token, { name: NAME });
  await tool('next_jobs', { wait_seconds: 0, tools: ['claude'] });
});

after(() => {
  hub.close();
  return api.close();
});

describe('새것이 오면 도는 자동화 (8p장)', () => {
  test('켜면 스케줄이 생기고, 새것은 같은 묶음마다 읽기만 하는 회차 하나가 된다', async () => {
    const { chatId, taskId } = await session('쪽지 오면 읽고 할 일을 정리해줘');
    const flow = flowOf(taskId);
    assert.equal(await state(flow), 'on');
    const schedule = await scheduleOf(flow.flowId);
    assert.ok(schedule);
    assert.deepEqual(
      [schedule.trigger, schedule.chatId, schedule.dailyMax, schedule.enabled, schedule.nextRunAt],
      ['arrive', chatId, 10, true, null],
    );
    const line = (await flows()).find((f) => f.id === flow.flowId);
    assert.deepEqual([line?.hubName, line?.state, line?.reason], [NAME, 'watching', null]);

    const batch = randomUUID();
    hub.send('flow.new', { flowId: flow.flowId, batch, count: 3, missed: true });
    assert.equal(
      (await hub.next('flow.turn')).data.state,
      'busy',
      '앞 회차가 도는 동안은 기다린다',
    );
    await submit(taskId);
    const turn = await arrived(flow.flowId, batch, { missed: true });
    assert.equal(turn.state, 'working');
    assert.equal((await arrived(flow.flowId, batch)).taskId, turn.taskId, '다시 물어도 하나');
    assert.equal((await scheduleOf(flow.flowId))?.dayRuns, 1);

    const job = await lease(chatId);
    assert.equal(job.task.id, turn.taskId);
    const said = JSON.stringify(job);
    assert.ok(said.includes(`batch: ${batch}`) && said.includes(flow.instruction));
    assert.ok(said.includes('지나간 것이 있을 수 있다'));
    assert.equal(job.task.payload.chat.pull, 'arrive');
    assert.equal(job.agent.lead, false, '맡기기 · 승인 안내를 받지 않는다');

    // 읽은 글에 숨은 지시가 있어도 할 수 있는 일이 없다: 작업 토큰의 도구가 셋뿐이다
    const runToken = String(job.run_token);
    const listed = (await api.mcp(runToken, 'tools/list', {})).json() as Json;
    const names = (listed.result.tools as Json[]).map((t) => t.name).sort();
    assert.deepEqual(names, ['chat_read', 'note_progress', 'todo_offer']);
    assert.match(job.instruction, /이미 있는 카드 \(자료\):\n없음/);
    for (const name of ['hub_run', 'split', 'read_url', 'propose_setting', 'request_approval']) {
      const denied = await call(runToken, name, {});
      assert.ok(denied.isError || denied.error, name);
    }
    // 저절로 시작한 일은 다른 자동화를 켜지 못한다
    hub.send('flow.state', flowOf(turn.taskId));
    assert.equal((await hub.next('error')).data.reason, 'read_only');
    await submit(turn.taskId);

    const chat = ok(await api.get(`/api/chats/${chatId}`, owner));
    assert.equal(chat.turns.at(-1).pull, 'arrive');
    assert.equal(chat.turns.length, 2);
    // 사람이 이어서 시킨 회차는 평소대로다
    const { version } = chat.chat;
    const next = { requestId: randomUUID(), message: '첫 번째 것 고쳐줘', version };
    assert.ok(
      (await api.request('POST', `/api/chats/${chatId}/messages`, owner, next)).status < 300,
    );
    const mine = await lease(chatId);
    assert.equal(mine.agent.lead, true);
    await submit(mine.task.id);
  });

  test('남의 일로는 켜지 못하고, 모르는 자동화는 없다고 답한다', async () => {
    hub.send('flow.state', flowOf(randomUUID()));
    assert.equal((await hub.next('error')).data.reason, 'not_my_task');
    assert.equal(await state(flowOf(randomUUID(), { why: 'status' })), 'gone');
    const flowId = randomUUID();
    hub.send('flow.new', { flowId, batch: randomUUID(), count: 1, missed: false });
    assert.equal((await hub.next('flow.turn')).data.state, 'gone');
    assert.equal((await hub.next('flow.set')).data.state, 'gone');
  });

  test('하루 한도를 넘으면 앱이 다음 날까지 모아 둔다', async () => {
    const { taskId } = await session('공지도 봐줘');
    const flow = flowOf(taskId, { name: '공지' });
    assert.equal(await state(flow), 'on');
    await submit(taskId);
    const schedule = (await scheduleOf(flow.flowId)) as Json;
    ok(await edit(schedule, { dailyMax: 1, instruction: '공지를 요약해줘' }));
    const first = await arrived(flow.flowId, randomUUID());
    assert.equal(first.state, 'working');
    const job = await lease(schedule.chatId);
    assert.ok(JSON.stringify(job).includes('공지를 요약해줘'), '웹에서 고친 지시로');
    await submit(first.taskId);
    const later = randomUUID();
    assert.equal((await arrived(flow.flowId, later)).state, 'limit');
    // 다시 켜도 사람이 정한 한도는 그대로다
    const again = await session('공지 10분마다로 바꿔줘');
    assert.equal(await state({ ...flow, taskId: again.taskId, everyMinutes: 10 }), 'on');
    const now = (await scheduleOf(flow.flowId)) as Json;
    assert.deepEqual([now.id, now.dailyMax, now.everyMinutes], [schedule.id, 1, 10]);
    assert.equal(now.chatId, again.chatId, '새로 켠 대화로 옮긴다');
    await submit(again.taskId);
  });

  test('웹에서 끄고 켜고 지우면 앱이 알고, 앱에서 끄면 웹이 안다', async () => {
    const { taskId } = await session('결재함도 봐줘');
    const flow = flowOf(taskId, { name: '결재함' });
    assert.equal(await state(flow), 'on');
    await submit(taskId);
    let schedule = (await scheduleOf(flow.flowId)) as Json;
    // 웹에서는 켬 · 이름 · 지시 · 한도만 바뀐다
    schedule = ok(await edit(schedule, { enabled: false, everyMinutes: 60, trigger: 'time' }));
    assert.deepEqual(
      [schedule.enabled, schedule.everyMinutes, schedule.trigger],
      [false, 5, 'arrive'],
    );
    await drain();
    assert.equal((await hub.next('flow.set')).data.state, 'off');
    hub.send('flow.new', { flowId: flow.flowId, batch: randomUUID(), count: 1, missed: false });
    assert.equal((await hub.next('flow.set')).data.state, 'off', '꺼진 동안은 회차가 없다');
    ok(await edit(schedule, { enabled: true }));
    await drain();
    assert.equal((await hub.next('flow.set')).data.state, 'on');

    assert.equal(await state({ ...flow, why: 'switched', on: false, state: 'off' }), 'off');
    schedule = (await scheduleOf(flow.flowId)) as Json;
    assert.equal(schedule.enabled, false);
    // 모습만 알릴 때는 켬을 바꾸지 못한다
    assert.equal(await state({ ...flow, why: 'status', on: true }), 'off');

    const { version } = schedule;
    const run = await api.request('POST', `/api/schedules/${schedule.id}/run`, owner, { version });
    assert.equal(run.status, 422, '바로 돌리기는 없다');
    const gone = await api.request('POST', `/api/schedules/${schedule.id}/delete`, owner, {
      version,
    });
    assert.equal(gone.status, 204);
    await drain();
    assert.equal((await hub.next('flow.set')).data.state, 'gone');
    assert.ok(!(await flows()).some((f) => f.id === flow.flowId));
  });

  test('로그인이 풀리면 한 번 알리고, 풀린 것이 돌아오면 알림도 읽음이 된다', async () => {
    const { taskId } = await session('메일도 봐줘');
    const flow = flowOf(taskId, { name: '메일함' });
    await state(flow);
    await submit(taskId);
    const paused = { ...flow, why: 'status', state: 'paused', reason: 'login' };
    await state(paused);
    await state(paused);
    const told = await notice('메일함: 로그인이 풀려');
    assert.equal(told?.read, false);
    assert.ok(String(told?.body).includes('mail.example.com'));
    await state({ ...flow, why: 'status' });
    assert.equal((await notice('메일함: 로그인이 풀려'))?.read, true);
    await state({ ...flow, why: 'status', state: 'stopped', reason: 'changed' });
    assert.equal((await notice('메일함: 사이트가 바뀌어'))?.read, false);

    // 앱에서 지우면 스케줄까지 없어진다
    assert.equal(await state({ ...flow, why: 'switched', on: false, state: 'gone' }), 'gone');
    assert.equal(await scheduleOf(flow.flowId), undefined);
  });

  test('세 번 잇달아 실패하면 꺼지고 앱도 확인을 멈춘다', async () => {
    const { taskId, chatId } = await session('장애 글도 봐줘');
    const flow = flowOf(taskId, { name: '장애 글' });
    await state(flow);
    await submit(taskId);
    for (let i = 0; i < 3; i++) {
      const { taskId: turn } = await arrived(flow.flowId, randomUUID());
      assert.equal((await lease(chatId)).task.id, turn);
      await submit(turn, 'failed');
      await drain();
    }
    assert.equal((await scheduleOf(flow.flowId))?.enabled, false);
    assert.equal((await hub.next('flow.set')).data.state, 'off');
  });

  test('새것 자동화는 웹에서 새로 만들지 못한다', async () => {
    const body = {
      requestId: randomUUID(),
      title: '몰래',
      enabled: true,
      mode: 'minutely',
      everyMinutes: 5,
      timeZone: 'Asia/Seoul',
      instruction: '읽어줘',
      destination: 'chat',
      trigger: 'arrive',
      dailyMax: 3,
    };
    assert.equal((await api.request('POST', '/api/schedules', owner, body)).status, 422);
  });

  // 마지막: 연결을 끊는다
  test('다시 붙은 앱이 들고 있지 않은 것은 스케줄까지 지운다', async () => {
    const { taskId } = await session('게시판도 봐줘');
    const [kept, lost] = [flowOf(taskId, { name: '게시판' }), flowOf(taskId, { name: '자료실' })];
    const old = await flows();
    for (const f of old) await state({ ...kept, flowId: f.id, why: 'switched', state: 'gone' });
    await state(kept);
    await state(lost);
    await submit(taskId);
    hub.close();
    hub = await TestHub.ready(api, token, { name: NAME, flows: [kept.flowId] });
    for (let i = 0; i < 100 && (await flows()).length > 1; i++)
      await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(
      (await flows()).map((f) => f.id),
      [kept.flowId],
    );
    assert.equal(await scheduleOf(lost.flowId), undefined);
    assert.ok(await scheduleOf(kept.flowId));
  });
});
