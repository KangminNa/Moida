import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, test } from 'node:test';
import { Database } from '../modules/platform';
import { ApiClient, type ApiResult, type TestUser } from './api-client';

// 찾기 (Moida 2, 2026-12-02): read_url은 읽은 페이지를 그 일의 출처 장부(task.sources)에 남기고, submit_result가 답 끝의
// "출처:" 단락을 장부와 맞춰 하네스 검사 "출처"를 더한다. 검색은 CLI의 웹 검색이라 장부에 남지 않는다 (2026-12-05 web-search 패키지를 지움).
// 바깥 페이지는 127.0.0.1의 테스트용 웹 서버로 흉내 낸다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;
/** WebPageGateway.TEST_LOOPBACK_ENV (모듈 안을 가져오지 않으려고 이름만) */
const LOOPBACK = 'MOIDA_READ_URL_TEST_LOOPBACK';

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let fake: Server;
let base: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

/** 에이전트에게 일 하나를 맡기고 러너가 빌린다 */
async function take(agentId: string): Promise<Json> {
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId,
      instruction: '랄프톤 우승자를 찾아 출처와 함께 정리',
    }),
    201,
  );
  for (let i = 0; i < 30; i++) {
    const { body } = await tool(runner, 'next_jobs', { limit: 10, tools: ['claude'] });
    const mine = (body.jobs as Json[]).find((j) => j.task.id === task.id);
    if (mine) return mine;
    if ((body.jobs as Json[]).length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

const agentOf = async (preset: string | null): Promise<string> => {
  if (preset) {
    const [row] =
      await db.sql`SELECT id FROM task.agents WHERE preset = ${preset} AND deleted_at IS NULL`;
    return String(row?.id);
  }
  return String(
    ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `찾기 ${randomUUID().slice(0, 6)}`,
        tool: 'claude',
      }),
      201,
    ).id,
  );
};

const submit = async (job: Json, text: string) => {
  const done = await tool(runner, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  assert.equal(done.ok, true, JSON.stringify(done.body));
  const [row] = await db.sql`SELECT result FROM task.tasks WHERE id = ${job.task.id}`;
  return ((row?.result as Json | undefined)?.checks ?? []) as Json[];
};

before(async () => {
  process.env[LOOPBACK] = '1';
  fake = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<title>우승 기사</title><p>2026 랄프톤 우승은 A팀</p>');
  });
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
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
        name: `source-runner-${randomUUID().slice(0, 6)}`,
      }),
      201,
    ).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  // 역할 에이전트(리서치)가 생기게 대표를 만든다
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '시작' }),
    201,
  );
});

after(async () => {
  delete process.env[LOOPBACK];
  await api.close();
  await new Promise<void>((r) => fake.close(() => r()));
});

beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('찾기: 출처 장부와 출처 검사', () => {
  test('read_url은 읽은 페이지를 장부에. 웹 검색 도구는 없다 (CLI의 웹 검색)', async () => {
    const job = await take(await agentOf(null));
    assert.equal(job.search, undefined, 'next_jobs에 search 칸이 없다');
    const gone = await tool(job.run_token, 'web_search', { query: '랄프톤 우승' });
    assert.equal(gone.ok, false, 'web_search 도구가 없다');
    const read = await tool(job.run_token, 'read_url', { url: `${base}/news` });
    assert.equal(read.ok, true, JSON.stringify(read.body));
    const rows = await db.sql`
      SELECT kind, via, url, query, tier FROM task.sources WHERE task_id = ${job.task.id} ORDER BY created_at, id`;
    assert.deepEqual(
      rows.map((r) => [r.kind, r.via, r.url ?? r.query, r.tier]),
      [['page', 'read_url', `${base}/news`, 'unknown']],
    );
    const detail = ok(await api.get(`/api/tasks/${job.task.id}`, owner));
    assert.deepEqual(
      detail.sources.map((s: Json) => [s.kind, s.tier]),
      [['page', 'unknown']],
      '작업 상세의 찾은 것',
    );
  });

  test('답의 출처가 읽은 주소면 통과, 읽지 않은 주소면 떨어진다 (하네스 검사 "출처")', async () => {
    const agentId = await agentOf(null);
    const good = await take(agentId);
    await tool(good.run_token, 'read_url', { url: `${base}/news` });
    const passed = await submit(good, `A팀이 우승했어요.\n\n출처:\n- 우승팀 — ${base}/news`);
    assert.deepEqual(
      passed.map((c) => [c.name, c.ok]),
      [['출처', true]],
    );
    const lazy = await take(agentId);
    const failed = await submit(lazy, `A팀이 우승했어요.\n\n출처:\n- 우승팀 — ${base}/other`);
    assert.equal(failed[0]?.ok, false);
    assert.match(String(failed[0]?.how), /읽지 않은 주소/);
    const plain = await take(agentId);
    assert.deepEqual(
      await submit(plain, '그냥 답'),
      [],
      '출처 단락이 없는 일반 일은 검사하지 않는다',
    );
  });

  test('리서치 에이전트의 일은 출처 단락이 꼭 있어야 한다', async () => {
    // 앞 파일이 남긴 역할 에이전트가 다른 도구 · 멈춤일 수 있다: 이 러너가 빌리게 맞춘다
    await db.sql`UPDATE task.agents SET tool = 'claude', status = 'active', runner_id = NULL WHERE preset = 'researcher'`;
    const job = await take(await agentOf('researcher'));
    const checks = await submit(job, '찾아봤는데 A팀 같아요');
    assert.deepEqual([checks[0]?.name, checks[0]?.ok], ['출처', false]);
  });
});
