import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { TestHub } from './hub-app';

// 허브 앱에서 바로 시키기 (T7 2026-12-18, docs/허브.md 8d장): 허브 기기도 ask_agent · agent_updates로 Moda에게 맡기고,
// 허브가 연 대화는 그 컴퓨터를 대상으로 한다 (T3의 target_hub_id)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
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

async function leaseOf(chatId: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(runner, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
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
  runner = (await api.runnerDevice(owner, 'ask-runner')).token;
  hubToken = await TestHub.device(api, owner, 'ask 노트북');
  hub = await TestHub.ready(api, hubToken, { name: '시키는 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '시키는 노트북')?.id;
});

after(() => {
  hub.close();
  return api.close();
});

describe('허브 앱에서 Moda에게 맡기기 (T7)', () => {
  test('허브 기기는 ask_agent · agent_updates를 보고, 연 대화는 그 컴퓨터가 대상이다. 회차 일에도 실린다', async () => {
    const tools = ((await api.mcp(hubToken, 'tools/list')).json() as Json).result.tools as Json[];
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('ask_agent') && names.includes('agent_updates'), names.join(','));

    const requestId = randomUUID();
    const sent = await tool(hubToken, 'ask_agent', {
      request_id: requestId,
      message: '다운로드 폴더의 PDF를 날짜별로 정리해줘',
    });
    assert.ok(sent.ok, sent.body.text);
    const chatId = String(sent.body.id);
    const chat = ok(await api.get(`/api/chats/${chatId}`, owner));
    assert.equal(
      chat.targetHubId ?? chat.chat?.targetHubId,
      hubId,
      '허브가 연 대화는 그 컴퓨터에서',
    );

    const again = await tool(hubToken, 'ask_agent', { request_id: requestId, message: '같은 말' });
    assert.equal(again.body.id, chatId, '같은 request_id는 같은 대화');

    const job = await leaseOf(chatId);
    assert.equal(job.task.payload.chat.targetHubId, hubId, '러너의 지시문에 일할 컴퓨터가 간다');

    const news = await tool(hubToken, 'agent_updates', { chat_id: chatId, wait_seconds: 0 });
    assert.ok(news.ok, news.body.text);
    assert.ok(news.body.cursor !== undefined, JSON.stringify(news.body));
  });

  test('허브가 아닌 맡기기 기기(확장)의 대화는 이 서버에서 한다. 허브는 남의 대화를 잇지 못한다', async () => {
    const ext = await api.connectDevice(owner, 'ask 확장');
    const { devices } = ok(await api.get('/api/devices', owner));
    const d = (devices as Json[]).find((x) => x.name === 'ask 확장') as Json;
    ok(
      await api.request('PATCH', `/api/devices/${d.id}`, owner, {
        scopes: [...d.scopes, 'delegate'],
        version: d.version,
      }),
    );
    const sent = await tool(ext, 'ask_agent', {
      request_id: randomUUID(),
      message: '이 페이지 요약',
    });
    assert.ok(sent.ok, sent.body.text);
    const chat = ok(await api.get(`/api/chats/${sent.body.id}`, owner));
    assert.equal(chat.targetHubId ?? chat.chat?.targetHubId ?? null, null);

    const other = await tool(hubToken, 'ask_agent', {
      request_id: randomUUID(),
      chat_id: sent.body.id,
      message: '내가 이어서',
    });
    assert.equal(other.ok, false, '다른 기기가 연 대화');
  });

  test('Moida 앱은 웹에서 연 대화도 그 컴퓨터가 대상이면 상태판에서 본다. 다른 컴퓨터 · 서버의 대화는 못 본다 (V2)', async () => {
    const open = async (target: string | null) =>
      String(
        ok(
          await api.request('POST', '/api/chats', owner, {
            requestId: randomUUID(),
            message: '바탕화면 정리',
            ...(target ? { target } : {}),
          }),
          201,
        ).id,
      );
    const mine = await open(hubId);
    const server = await open(null);
    const board = async (token: string, chatId: string) => {
      const got = await tool(token, 'agent_updates', { chat_id: chatId, wait_seconds: 0 });
      assert.ok(got.ok, got.body.text);
      return got.body.board as Json[];
    };
    const [row] = await board(hubToken, mine);
    assert.equal(row?.chat_id, mine);
    assert.equal(row?.state, 'working');
    assert.equal(row?.ask, null);
    assert.equal(row?.asked_from, null, '웹에서 연 대화');
    assert.equal(row?.progress, null);
    assert.equal(row?.last_text, '바탕화면 정리');
    assert.deepEqual(await board(hubToken, server), []);

    const otherToken = await TestHub.device(api, owner, 'ask 다른 노트북');
    const other = await TestHub.ready(api, otherToken, { name: '다른 노트북' });
    try {
      assert.deepEqual(await board(otherToken, mine), []);
      assert.equal((await tool(otherToken, 'stop_agent', { chat_id: mine })).ok, false);
    } finally {
      other.close();
    }
    // 앱의 멈춤: 그 컴퓨터를 향한 대화 하나만
    assert.equal((await tool(hubToken, 'stop_agent', { chat_id: server })).ok, false);
    const stopped = await tool(hubToken, 'stop_agent', { chat_id: mine });
    assert.deepEqual(stopped.body, { chat_id: mine, stopped: true });
    assert.equal((await board(hubToken, mine))[0]?.state, 'failed');
  });

  test('Claude Code에서 맡긴 일 (A2): 허락한 폴더의 사본에서 하고, 도구가 남고, 다시 보내면 처음 것', async () => {
    const grant = { hand: 'files', target: '/Users/me/code', mode: 'write' };
    ok(await api.request('POST', `/api/hubs/${hubId}/grants`, owner, grant), 201);
    const ask = (more: Json) =>
      tool(hubToken, 'ask_agent', { request_id: randomUUID(), message: '테스트 고쳐 줘', ...more });
    const request_id = randomUUID();
    const first = { request_id, work_dir: '/Users/me/code/app', copy: true, from: 'claude_code' };
    const sent = await ask(first);
    assert.ok(sent.ok, sent.body.text);
    assert.equal(sent.body.workDir, '/Users/me/code/app');
    assert.equal(sent.body.targetHubId, hubId);
    assert.equal(sent.body.askedFrom, 'claude_code');
    assert.match(sent.body.copy.branch, /^moida\/\d{4}-[0-9a-f]{4}$/);
    assert.equal((await ask(first)).body.id, sent.body.id);

    const here = await ask({ work_dir: '/Users/me/code/app', from: 'codex' });
    assert.deepEqual([here.body.copy, here.body.askedFrom], [null, 'codex']);

    const refused = async (args: Json, why: string) => {
      const got = await ask(args);
      assert.equal(got.ok, false, JSON.stringify(args));
      assert.match(got.body.text, new RegExp(why));
    };
    await refused({ work_dir: '/Users/me/other' }, 'work_dir_not_granted');
    await refused({ copy: true }, 'copy_needs_dir');
    await refused({ from: 'cursor' }, 'claude_code');
    await refused({ chat_id: sent.body.id, work_dir: '/Users/me/code' }, '새 대화를 열 때만');
  });

  test('코드 작업 · 데스크톱 작업 (5d-2): 종류와 자리가 상태판에, 다시 열면 사람이 한 말도 온다', async () => {
    const ask = (args: Json) => tool(hubToken, 'ask_agent', { request_id: randomUUID(), ...args });
    const code = await ask({
      message: '버튼 고쳐 줘',
      kind: 'code',
      work_dir: '/Users/me/code/app',
      copy: true,
    });
    assert.ok(code.ok, code.body.text);
    const look = async (chatId: string, more: Json = {}) =>
      (await tool(hubToken, 'agent_updates', { chat_id: chatId, wait_seconds: 0, ...more })).body;
    const seen = await look(code.body.id);
    assert.equal(seen.board[0].kind, 'code');
    assert.equal(seen.board[0].place.dir, '/Users/me/code/app');
    assert.match(seen.board[0].place.branch, /^moida\//);
    assert.deepEqual(
      seen.said.map((s: Json) => s.text),
      ['버튼 고쳐 줘'],
    );
    assert.equal(
      (await look(code.body.id, { after: seen.cursor })).said,
      undefined,
      '처음 볼 때만',
    );

    const bad = await ask({ message: '몰라', kind: 'video' });
    assert.match(bad.body.text, /code · desktop/);
    const moved = await ask({ message: '이어서', chat_id: code.body.id, kind: 'desktop' });
    assert.match(moved.body.text, /새 대화를 열 때만/);
  });

  test('데스크톱 작업은 두 개까지만 함께 빌려준다. 코드 작업은 그대로 나간다 (5d-2)', async () => {
    const pc = await TestHub.device(api, owner, 'ask 화면 노트북');
    const link = await TestHub.ready(api, pc, { name: '화면 노트북' });
    try {
      const take = async () => {
        const args = { wait_seconds: 0, limit: 10, tools: ['claude'] };
        const got = await tool(pc, 'next_jobs', args);
        assert.ok(got.ok, got.body.text);
        return ((got.body.jobs ?? []) as Json[]).map((j) => j.task.payload.chat.chatId as string);
      };
      await take(); // 이 컴퓨터가 일을 받는다고 알린다
      const ids: string[] = [];
      for (const kind of ['desktop', 'desktop', 'desktop', undefined]) {
        const args = { request_id: randomUUID(), message: '해 줘', ...(kind ? { kind } : {}) };
        const sent = await tool(pc, 'ask_agent', args);
        assert.ok(sent.ok, sent.body.text);
        ids.push(sent.body.id);
      }
      assert.deepEqual((await take()).sort(), [ids[0], ids[1], ids[3]].sort());
      assert.deepEqual(await take(), []);
      assert.ok((await tool(pc, 'stop_agent', { chat_id: ids[0] })).ok);
      assert.deepEqual(await take(), [ids[2]], '하나가 끝나면 다음 것');
    } finally {
      link.close();
    }
  });

  test('Moida 앱이 아닌 기기는 폴더를 주지 못한다 (A2)', async () => {
    const plain = await api.connectDevice(owner, 'ask 도구');
    const { devices } = ok(await api.get('/api/devices', owner));
    const d = (devices as Json[]).find((x) => x.name === 'ask 도구') as Json;
    const scopes = [...d.scopes, 'delegate'];
    ok(await api.request('PATCH', `/api/devices/${d.id}`, owner, { scopes, version: d.version }));
    const got = await tool(plain, 'ask_agent', {
      request_id: randomUUID(),
      message: '고쳐 줘',
      work_dir: '/Users/me/code',
    });
    assert.equal(got.ok, false);
    assert.match(got.body.text, /work_dir_needs_hub/);
  });

  test('허브 프로필은 hub · sessions · delegate, 방문자는 기기 목록을 못 본다', async () => {
    const { devices } = ok(await api.get('/api/devices', owner));
    const mine = (devices as Json[]).find((d) => d.name === 'ask 노트북');
    assert.ok(mine);
    assert.deepEqual([...(mine.scopes as string[])].sort(), ['delegate', 'hub', 'run', 'sessions']);
    assert.equal((await api.get('/api/devices', TestUser.visitor)).status, 403);
  });
});
