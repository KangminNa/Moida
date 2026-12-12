import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 찾기 (2026-12-12): GET api/find · MCP find. 보는 사람별: 방문자 403 · 러너 기기 거절 · 관리자와 작업 토큰(에이전트)은 찾는다.
// 파일(이름 · 문서 글) · 대화(제목) · 스크랩(메모)을 한 번에 찾고, 휴지통의 파일은 빠진다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let agentToken: string;
const mark = `찾기${randomUUID().slice(0, 6)}`;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

/** 에이전트 하나에 일을 맡기고 러너가 빌려 작업 토큰을 받는다 */
async function runToken(): Promise<string> {
  const agent = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `찾기 ${randomUUID().slice(0, 8)}`,
      tool: 'claude',
    }),
    201,
  );
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: agent.id,
      instruction: '자료 찾기',
    }),
    201,
  );
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(runner, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = body.jobs as Json[];
    const mine = jobs.find((j) => j.task.id === task.id);
    if (mine) return String(mine.run_token);
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '찾기',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'find-runner',
      }),
      201,
    ).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  agentToken = await runToken();

  // 문서 글에 든 말 (에이전트가 만든 문서), 이름에 든 말 (휴지통으로 보낼 파일), 대화 제목, 스크랩 메모
  const doc = await tool(agentToken, 'drive_put', {
    request_id: randomUUID(),
    name: '회의 정리',
    body: `# 회의\n\n다음 주에 ${mark} 견적을 다시 본다`,
  });
  assert.ok(doc.ok, doc.body.text);
  const query = new URLSearchParams({ name: `${mark} 버릴 것.txt`, requestId: randomUUID() });
  const res = await fetch(`${api.baseUrl}/api/drive/files?${query}`, {
    method: 'POST',
    headers: { cookie: owner.header, 'content-type': 'application/octet-stream' },
    body: Buffer.from('버림'),
  });
  assert.equal(res.status, 201, await res.clone().text());
  const thrown = (await res.json()) as Json;
  ok(
    await api.request('POST', `/api/drive/files/${thrown.id}/trash`, owner, {
      version: thrown.version,
    }),
  );
  ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: `${mark} 여행 계획 짜 줘`,
    }),
    201,
  );
  ok(
    await api.request('POST', '/api/basket/items', owner, {
      requestId: randomUUID(),
      kind: 'note',
      note: `가게 이름은 ${mark}`,
    }),
    201,
  );
});

after(() => api.close());

describe('찾기 (api/find · MCP find)', () => {
  test('방문자 403, 러너 기기는 도구를 쓰지 못한다, 빈 글자는 400', async () => {
    assert.equal((await api.get(`/api/find?q=${mark}`)).status, 403);
    assert.equal((await api.get(`/api/find?q=${mark}`, TestUser.visitor)).status, 403);
    assert.equal((await tool(runner, 'find', { q: mark })).ok, false);
    assert.equal((await api.get('/api/find?q=%20', owner)).status, 400);
  });

  test('관리자: 파일 글 · 대화 · 스크랩을 한 번에, 휴지통의 파일은 빠진다', async () => {
    const found = ok(await api.get(`/api/find?q=${encodeURIComponent(mark)}`, owner));
    assert.equal(found.q, mark);
    const kinds = new Set((found.items as Json[]).map((i) => i.kind));
    for (const kind of ['file', 'chat', 'scrap']) assert.ok(kinds.has(kind), `${kind} 없음`);
    const file = (found.items as Json[]).find((i) => i.kind === 'file');
    assert.equal(file?.title, '회의 정리');
    assert.match(String(file?.snippet), new RegExp(mark));
    assert.match(String(file?.href), /^\/admin\/drive\?file=/);
    assert.ok(!(found.items as Json[]).some((i) => String(i.title).includes('버릴 것')));
    const chat = (found.items as Json[]).find((i) => i.kind === 'chat');
    assert.match(String(chat?.href), /^\/admin\/chats\//);
  });

  test('kind로 한 종류만, 대소문자 없이', async () => {
    const only = ok(await api.get(`/api/find?q=${encodeURIComponent(mark)}&kind=scrap`, owner));
    assert.deepEqual([...new Set((only.items as Json[]).map((i) => i.kind))], ['scrap']);
    const none = ok(await api.get(`/api/find?q=${randomUUID()}`, owner));
    assert.deepEqual(none.items, []);
  });

  test('작업 토큰(에이전트)도 같은 것을 찾는다', async () => {
    const found = await tool(agentToken, 'find', { q: mark, kind: 'file' });
    assert.ok(found.ok, found.body.text);
    assert.deepEqual(
      (found.body.items as Json[]).map((i) => i.title),
      ['회의 정리'],
    );
  });
});
