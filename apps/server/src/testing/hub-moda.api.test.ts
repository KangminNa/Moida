import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { TestHub } from './hub-app';

// 앱 안의 Moda (M2 2026-12-20, docs/허브.md 5h): 생각은 세션을 쥔 컴퓨터에서, 세션은 서버가.
// 대상 컴퓨터의 Moida 앱 러너(허브 기기 토큰의 run)는 그 컴퓨터의 일만 빌리고, 서버 러너는 그 일을 건너뛴다.
// 앱 러너가 꺼져 있으면 일은 기다리고, 관리자가 대화를 서버로 옮기면 기다리던 일도 서버로 간다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let server: string;
let hub: TestHub;
let hubId: string;
let hubToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

/** token의 러너가 빌린 일 가운데 그 대화의 것 (없으면 null). 다른 일은 빌린 채 둔다 */
async function leased(token: string, chatId: string): Promise<Json | null> {
  for (let round = 0; round < 20; round++) {
    const { ok: done, body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    assert.ok(done, body.text);
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    if (mine) return mine;
    if (jobs.length === 0) return null;
  }
  return null;
}

async function ask(message: string): Promise<string> {
  const sent = await tool(hubToken, 'ask_agent', { request_id: randomUUID(), message });
  assert.ok(sent.ok, sent.body.text);
  return String(sent.body.id);
}

async function row(chatId: string): Promise<Json> {
  const { chats } = ok(await api.get('/api/chats', owner));
  const found = (chats as Json[]).find((c) => c.id === chatId);
  assert.ok(found, '목록에 대화가 있다');
  return found;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  server = (await api.runnerDevice(owner, 'moda-server')).token;
  hubToken = await TestHub.device(api, owner, 'moda 노트북');
  hub = await TestHub.ready(api, hubToken, { name: 'Moda 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === 'Moda 노트북')?.id;
  // 앱 러너가 한 번 닿아 이 컴퓨터에 Moda가 있음을 알린다 (엔진 claude)
  assert.equal(
    (await tool(hubToken, 'next_jobs', { wait_seconds: 0, tools: ['claude'] })).ok,
    true,
  );
});

after(() => {
  hub.close();
  return api.close();
});

describe('앱 안의 Moda (M2)', () => {
  test('그 컴퓨터의 대화는 그 컴퓨터의 앱 러너만 빌린다. 목록에는 Moda가 켜져 있다고 보인다', async () => {
    const chatId = await ask('다운로드 폴더 정리해줘');
    assert.equal(await leased(server, chatId), null, '서버 러너는 건너뛴다');
    const job = await leased(hubToken, chatId);
    assert.ok(job, '앱 러너가 빌린다');
    assert.equal(job.task.payload.chat.targetHubId, hubId);
    assert.equal((await row(chatId)).computerModa, 'on');
    const detail = ok(await api.get(`/api/chats/${chatId}`, owner));
    assert.equal(detail.computerModa, 'on', '대화 화면도 같다');
  });

  test('관리자가 대화를 서버로 옮기면 기다리던 일도 서버 러너가 빌린다. 방문자는 옮기지 못한다', async () => {
    const chatId = await ask('바탕화면 사진 모아줘');
    const before = await row(chatId);
    const visitor = await api.request('PATCH', `/api/chats/${chatId}`, TestUser.visitor, {
      version: before.version,
      target: 'server',
    });
    assert.ok([401, 403].includes(visitor.status), visitor.text);
    ok(
      await api.request('PATCH', `/api/chats/${chatId}`, owner, {
        version: before.version,
        target: 'server',
      }),
    );
    assert.equal(await leased(hubToken, chatId), null, '앱 러너는 이제 빌리지 않는다');
    const job = await leased(server, chatId);
    assert.ok(job, '서버 러너가 빌린다');
    assert.equal((await row(chatId)).computerModa, null, '서버가 한다');
  });

  test('앱 러너가 없는 컴퓨터(옛 앱)의 대화는 서버 러너가 한다', async () => {
    const oldToken = await TestHub.device(api, owner, 'moda 옛 노트북');
    const old = await TestHub.ready(api, oldToken, { name: '옛 노트북' });
    try {
      const sent = await tool(oldToken, 'ask_agent', {
        request_id: randomUUID(),
        message: '메모 앱 열어줘',
      });
      assert.ok(sent.ok, sent.body.text);
      const chatId = String(sent.body.id);
      assert.ok(await leased(server, chatId), '서버 러너가 대신한다');
      assert.equal((await row(chatId)).computerModa, null);
    } finally {
      old.close();
    }
  });
});
