import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { OutboxWorker } from '../../platform';

// 답장 오면 이어서 답하기 (V5b 2026-12-24, docs/허브.md 5z-3장): 앱이 알린 모습을 적고, 상대의 새 말이 오면
// 같은 세션에 회차 하나를 넣고, 늦게 누른 답의 기록을 받고, 웹에서 멈춘다. 읽은 말은 서버에 없다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let token: string;
let hub: TestHub;
const HELLO = { name: '답장 노트북' };

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json() as Json;
  assert.ok(json.result && !json.result.isError, JSON.stringify(json));
  return json.result.structuredContent;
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

const submit = (taskId: string) =>
  tool('submit_result', {
    task_id: taskId,
    request_id: randomUUID(),
    status: 'done',
    result: { text: '답장을 준비했어요' },
  });

/** 이 컴퓨터의 세션 하나. 첫 회차를 빌린 채로 */
async function session(message: string): Promise<{ chatId: string; taskId: string }> {
  const sent = await tool('ask_agent', { request_id: randomUUID(), message });
  const chatId = String(sent.id);
  return { chatId, taskId: String((await lease(chatId)).task.id) };
}

function watchOf(taskId: string, over: Json = {}): Json {
  return {
    watchId: randomUUID(),
    taskId,
    app: 'kakaotalk',
    partner: '김민준',
    state: 'watching',
    reason: null,
    n: 0,
    replies: 0,
    max: 10,
    until: new Date(Date.now() + 7_200_000).toISOString(),
    ...over,
  };
}

const list = async (chatId: string): Promise<Json[]> =>
  ok(await api.get(`/api/reply-watches?chat=${chatId}`, owner)).watches;

async function seen(chatId: string, state: string): Promise<Json> {
  let last: Json[] = [];
  for (let i = 0; i < 100; i++) {
    last = await list(chatId);
    const found = last.find((w) => w.state === state);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`${state}가 되지 않았다: ${JSON.stringify(last)}`);
}

/** 깨움이 회차가 될 때까지 앱처럼 다시 묻는다 */
async function woken(report: Json): Promise<Json> {
  for (let i = 0; i < 40; i++) {
    hub.send('watch.state', report);
    const { data } = await hub.next('watch.turn');
    if (data.state !== 'busy') return data;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('회차가 열리지 않았다');
}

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
  token = await TestHub.device(api, owner, '답장 노트북');
  hub = await TestHub.ready(api, token, HELLO);
  await tool('next_jobs', { wait_seconds: 0, tools: ['claude'] });
});

after(() => {
  hub.close();
  return api.close();
});

describe('답장 지켜보기 (V5b)', () => {
  test('새 말 → 같은 세션에 회차 하나 → 누르기를 기다리면 알림 → 회차가 끝난 뒤의 보내기 기록도 받는다', async () => {
    const { chatId, taskId } = await session('민준이 답장 오면 이어서 답해 줘');
    const watch = watchOf(taskId);
    hub.send('watch.state', watch);
    const row = await seen(chatId, 'watching');
    assert.deepEqual(
      [row.app, row.partner, row.replies, row.max, row.mine],
      ['kakaotalk', '김민준', 0, 10, true],
    );

    // 앞 회차가 도는 동안에는 기다린다
    const heard = { ...watch, state: 'heard', n: 1 };
    hub.send('watch.state', heard);
    assert.equal((await hub.next('watch.turn')).data.state, 'busy');
    await submit(taskId);
    const turn = await woken(heard);
    assert.equal(turn.n, 1);
    assert.ok(turn.taskId && turn.taskId !== taskId);
    assert.equal((await woken(heard)).taskId, turn.taskId, '다시 물어도 회차는 하나');

    const job = await lease(chatId);
    assert.equal(job.task.id, turn.taskId);
    const said = JSON.stringify(job);
    assert.ok(said.includes('pc_watch_read') && said.includes(`watch_id: ${watch.watchId}`));
    // 상대가 쓴 글이 시작한 일이라 읽기만 한다: 숨은 지시를 따라도 할 수 있는 일이 없다
    const listed = (await api.mcp(String(job.run_token), 'tools/list', {})).json() as {
      result: { tools: { name: string }[] };
    };
    const names = listed.result.tools.map((t) => t.name);
    assert.ok(names.includes('chat_read') && names.includes('session_find'));
    for (const name of ['hub_run', 'split', 'read_url', 'request_approval', 'drive_put'])
      assert.ok(!names.includes(name), name);

    const chat = ok(await api.get(`/api/chats/${chatId}`, owner));
    assert.equal(chat.turns.at(-1).pull, 'reply');
    assert.equal(chat.turns.length, 2);

    hub.send('watch.state', { ...watch, taskId: turn.taskId, state: 'drafted', n: 1 });
    await seen(chatId, 'drafted');
    const told = await notice('김민준에게 보낼 답장');
    assert.equal(told?.read, false);
    await submit(turn.taskId);

    // 사람이 늦게 눌렀다: 회차는 끝났지만 이 지켜보기의 일이다
    const script = {
      goal: '김민준에게 답장 보내기',
      scope: { hands: ['desktop'], sites: [], apps: ['kakaotalk'], folders: [] },
      steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args: { goal: '보낸다' } }],
      limits: { seconds: 30, retries: 0, l2_turns: 0 },
    };
    const id = randomUUID();
    hub.send('script.local', { id: randomUUID(), taskId: turn.taskId, script });
    assert.equal((await hub.next('error')).data.reason, 'not_my_task', '지켜보기 없이는 못 한다');
    hub.send('script.local', { id: randomUUID(), taskId, script, watchId: watch.watchId });
    assert.equal((await hub.next('error')).data.reason, 'not_my_task', '넘겨준 앞 일도 못 한다');
    hub.send('script.local', { id, taskId: turn.taskId, script, watchId: watch.watchId });
    const sent = async (): Promise<string | null> => {
      const res = await api.get(`/api/hub-scripts/${id}`, owner);
      return res.status === 200 ? ok(res).status : null;
    };
    for (let i = 0; i < 100 && (await sent()) === null; i++)
      await new Promise((r) => setTimeout(r, 20));
    // 회차가 끝났다는 이벤트가 늦게 처리되거나 앱이 다시 붙어도 누른 답은 끝까지 나간다 (2026-12-24)
    for (let i = 0; i < 200 && (await api.service(OutboxWorker).tick()) > 0; i++);
    assert.equal(await sent(), 'sent');
    hub.close();
    await hub.closed();
    hub = await TestHub.ready(api, token, { ...HELLO, watches: [watch.watchId] });
    const again = (await hub.next('script')).data;
    assert.deepEqual([again.id, again.local], [id, true]);
    await assert.rejects(hub.next('stop', 200), /받지 못했다/);
    hub.send('event', { scriptId: id, kind: 'script.end', data: { status: 'done', summary: '' } });
    hub.send('watch.state', { ...watch, taskId: turn.taskId, n: 1, replies: 1 });
    assert.equal((await seen(chatId, 'watching')).replies, 1);
    assert.equal(ok(await api.get(`/api/hub-scripts/${id}`, owner)).id, id);
    assert.equal((await notice('김민준에게 보낼 답장'))?.read, true, '누르면 알림도 읽음');
  });

  test('지켜보는 일이어도 그 회차의 다른 로컬 스크립트는 대화를 멈추면 함께 멈춘다', async () => {
    const { chatId, taskId } = await session('답장을 기다리며 다른 일도 해 줘');
    hub.send('watch.state', watchOf(taskId));
    await seen(chatId, 'watching');
    const script = {
      goal: '파일 정리',
      scope: { hands: ['desktop'], sites: [], apps: ['kakaotalk'], folders: [] },
      steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args: { goal: '정리한다' } }],
      limits: { seconds: 30, retries: 0, l2_turns: 0 },
    };
    const id = randomUUID();
    hub.send('script.local', { id, taskId, script });
    const status = async () => {
      const res = await api.get(`/api/hub-scripts/${id}`, owner);
      return res.status === 200 ? ok(res).status : null;
    };
    for (let i = 0; i < 100 && (await status()) === null; i++)
      await new Promise((r) => setTimeout(r, 20));
    const { version } = ok(await api.get(`/api/chats/${chatId}`, owner)).chat;
    ok(await api.request('POST', `/api/chats/${chatId}/pause`, owner, { version }));
    for (let i = 0; i < 200 && (await api.service(OutboxWorker).tick()) > 0; i++);
    assert.equal((await hub.next('stop')).data.id, id);
    assert.equal(await status(), 'stopped');
  });

  test('웹에서 멈추면 앱도 멈춘다. 꺼진 사이에 멈춘 것은 다시 붙을 때, 앱이 모르는 것은 끝난 것으로', async () => {
    const { chatId, taskId } = await session('서연이 답장 기다려 줘');
    const [one, two, three] = [watchOf(taskId), watchOf(taskId), watchOf(taskId)];
    for (const w of [one, two, three]) hub.send('watch.state', w);
    for (let i = 0; i < 100 && (await list(chatId)).length < 3; i++)
      await new Promise((r) => setTimeout(r, 20));
    const stop = (id: string, who = owner) =>
      api.request('POST', `/api/reply-watches/${id}/stop`, who);
    assert.ok([401, 403].includes((await stop(one.watchId, TestUser.visitor)).status));
    const stopped = ok(await stop(one.watchId));
    assert.deepEqual([stopped.state, stopped.reason], ['stopped', 'person']);
    assert.equal((await hub.next('watch.off')).data.watchId, one.watchId);
    // 멈춘 것은 앱이 늦게 보낸 모습으로 되살아나지 않고, 앱에 다시 알린다
    hub.send('watch.state', { ...one, state: 'heard', n: 1 });
    assert.equal((await hub.next('watch.off')).data.watchId, one.watchId);

    hub.close();
    await hub.closed();
    ok(await stop(two.watchId));
    hub = await TestHub.ready(api, token, { ...HELLO, watches: [two.watchId] });
    assert.equal((await hub.next('watch.off')).data.watchId, two.watchId);
    for (let i = 0; i < 100; i++) {
      const row = (await list(chatId)).find((w) => w.id === three.watchId);
      if (row?.state === 'stopped') {
        assert.equal(row.reason, 'app_closed');
        break;
      }
      assert.ok(i < 99, '앱이 모르는 것은 끝난다');
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(ok(await stop(two.watchId)).state, 'stopped', '두 번 멈춰도 같다');
    await submit(taskId);
  });

  test('이 컴퓨터의 일이 아니거나 모양이 틀리면 받지 않는다. 대화를 서버로 옮기면 끝난다', async () => {
    const { chatId, taskId } = await session('지우 답장 기다려 줘');
    hub.send('watch.state', watchOf(randomUUID()));
    assert.equal((await hub.next('error')).data.reason, 'not_my_task');
    hub.send('watch.state', { ...watchOf(taskId), lines: ['상대의 말'] });
    await hub.next('error');
    assert.deepEqual(await list(chatId), []);

    const watch = watchOf(taskId);
    hub.send('watch.state', watch);
    await seen(chatId, 'watching');
    const other = await TestHub.ready(api, await TestHub.device(api, owner, '답장 다른 노트북'), {
      name: '답장 다른 노트북',
    });
    other.send('watch.state', { ...watch, state: 'stopped', reason: 'person' });
    await other.next('error');
    other.close();
    assert.equal((await list(chatId))[0]?.state, 'watching');

    await submit(taskId);
    const { chats } = ok(await api.get('/api/chats', owner));
    const { version } = (chats as Json[]).find((c) => c.id === chatId) as Json;
    ok(await api.request('PATCH', `/api/chats/${chatId}`, owner, { version, target: 'server' }));
    assert.equal((await woken({ ...watch, state: 'heard', n: 1 })).state, 'gone');
    assert.equal((await seen(chatId, 'stopped')).reason, 'gone');
  });
});
