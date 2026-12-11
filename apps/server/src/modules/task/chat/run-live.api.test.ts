import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 실시간 보기 (2026-12-10, 사용자 "채팅이 자꾸 끊겨 · 생각하는 거 작업하는 거 보게").
// 러너가 run_live로 쓰는 중인 답 · 생각 · 하는 일을 보내면 관리자의 대화 화면이 GET api/chats/:id/live(SSE)로 받는다.
// 임대를 쥔 러너만 보내고, 관리자만 열며, 다른 대화의 일은 섞이지 않는다. DB에는 남지 않는다.

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let other: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  return res.json().result as Json;
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const result = await call(token, name, args);
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent ?? {};
}

async function runnerDevice(name: string): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  return token;
}

async function openChat(message: string): Promise<{ chat: Json; taskId: string }> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message }),
    201,
  );
  const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
  const job = jobs.find((j) => j.task.payload.chat?.chatId === chat.id);
  assert.ok(job, '회차가 빌려지지 않았다');
  return { chat, taskId: job.task.id };
}

/** SSE를 열어 live 사건을 하나씩 읽는다. 다 읽으면 close로 끊는다 */
async function openLive(chatId: string, as = owner) {
  const stop = new AbortController();
  const res = await fetch(`${api.baseUrl}/api/chats/${chatId}/live`, {
    headers: as.header ? { cookie: as.header } : {},
    signal: stop.signal,
  });
  const reader = res.body?.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async (): Promise<Json> => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block.split('\n').find((l) => l.startsWith('data: '));
        if (block.includes('event: live') && data) return JSON.parse(data.slice(6));
        continue;
      }
      const chunk = await reader?.read();
      if (!chunk || chunk.done) throw new Error('흘려보내기가 끝났다');
      buffer += decoder.decode(chunk.value, { stream: true });
    }
  };
  return { res, next, close: () => stop.abort() };
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '실시간', siteUrl: api.baseUrl, version });
  runner = await runnerDevice('live-runner');
  other = await runnerDevice('live-other');
});

after(async () => {
  await api.close();
});

describe('실시간 보기', () => {
  test('방문자는 열지 못하고, 없는 대화는 404', async () => {
    const visitor = await fetch(`${api.baseUrl}/api/chats/${randomUUID()}/live`);
    assert.equal(visitor.status, 403);
    await visitor.body?.cancel();
    const missing = await api.get(`/api/chats/${randomUUID()}/live`, owner);
    assert.equal(missing.status, 404, missing.text);
  });

  test('러너가 보낸 쓰는 중인 답 · 생각 · 하는 일이 그 대화에만 흘러간다', async () => {
    const { chat, taskId } = await openChat('실시간으로 보여 줘');
    const { chat: quiet } = await openChat('다른 대화');
    const live = await openLive(chat.id);
    const still = await openLive(quiet.id);
    try {
      assert.match(String(live.res.headers.get('content-type')), /^text\/event-stream/);
      assert.match(String(live.res.headers.get('cache-control')), /no-transform/);
      assert.deepEqual((await live.next()).tasks, []);
      assert.deepEqual((await still.next()).tasks, []);

      const kept = await tool(runner, 'run_live', {
        task_id: taskId,
        text: '안녕하세요, 지금',
        thinking: '먼저 무엇을 물었는지 본다',
        doing: '파일 읽는 중',
      });
      assert.equal(kept.kept, true);
      assert.equal(kept.chat, true);
      const first = (await live.next()).tasks;
      assert.equal(first.length, 1);
      assert.equal(first[0].taskId, taskId);
      assert.equal(first[0].text, '안녕하세요, 지금');
      assert.equal(first[0].thinking, '먼저 무엇을 물었는지 본다');
      assert.equal(first[0].doing, '파일 읽는 중');
      assert.ok(first[0].agentName);

      // 같은 모습은 알리지 않는다
      const same = await tool(runner, 'run_live', {
        task_id: taskId,
        text: '안녕하세요, 지금',
        thinking: '먼저 무엇을 물었는지 본다',
        doing: '파일 읽는 중',
      });
      assert.equal(same.kept, false);

      // 늘 통째로: 다음 모습이 앞의 것을 바꾼다
      await tool(runner, 'run_live', { task_id: taskId, text: '안녕하세요, 지금 보여 드릴게요' });
      const second = (await live.next()).tasks;
      assert.equal(second[0].text, '안녕하세요, 지금 보여 드릴게요');
      assert.equal(second[0].doing, '');
    } finally {
      live.close();
      still.close();
    }
    // 다른 대화를 새로 열어도 이 일은 보이지 않는다
    const again = await openLive(quiet.id);
    try {
      assert.deepEqual((await again.next()).tasks, []);
    } finally {
      again.close();
    }
  });

  test('임대를 쥐지 않은 러너는 보내지 못한다', async () => {
    const { taskId } = await openChat('남의 일');
    const result = await call(other, 'run_live', { task_id: taskId, text: '가로채기' });
    assert.ok(result.isError, JSON.stringify(result));
  });
});
