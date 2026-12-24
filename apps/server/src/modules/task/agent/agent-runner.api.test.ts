import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 에이전트와 러너 (R7, 2026-12-16): 에이전트를 러너에 묶던 칸(2026-11-14)은 지웠다. 러너는 서버 안에만 있고
// 에이전트의 일은 아무 러너나 빌린다. 모델 · 생각 강도는 일과 함께 러너에게 간다.

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
/** 러너 둘 (run 권한 기기) */
const tokens: Record<string, string> = {};
/** task.runners의 id */
const runnerIds: Record<string, string> = {};

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function jobs(token: string): Promise<Json[]> {
  const res = await api.mcp(token, 'tools/call', { name: 'next_jobs', arguments: {} });
  assert.equal(res.status, 200, res.text);
  return (res.json().result as Json).structuredContent?.jobs ?? [];
}

const agent = async (name: string, more: Json = {}) =>
  ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `${name} ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
      ...more,
    }),
    201,
  );
const current = async (id: unknown) =>
  (ok(await api.get('/api/agents', owner)).agents as Json[]).find((a) => a.id === id) as Json;
const patch = async (id: unknown, body: Json) =>
  api.request('PATCH', `/api/agents/${id}`, owner, {
    version: (await current(id)).version,
    ...body,
  });
const task = async (agentId: unknown, more: Json = {}) =>
  ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId,
      instruction: '일',
      ...more,
    }),
    201,
  );

async function runner(name: string): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  return token;
}

/** 러너가 처음 닿으면 줄이 생긴다. 기기 id로 줄의 id를 찾는다 */
async function rowOf(token: string, deviceName: string): Promise<string> {
  await jobs(token);
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === deviceName) as Json;
  const { runners } = ok(await api.get('/api/runners', owner));
  return (runners as Json[]).find((r) => r.deviceId === device.id)?.id;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '러너', siteUrl: api.baseUrl, version });
  for (const name of ['mine', 'server']) {
    tokens[name] = await runner(`pin-${name}`);
    runnerIds[name] = await rowOf(tokens[name] as string, `pin-${name}`);
  }
  // 대표는 첫 대화에서 생긴다 (같은 DB를 쓰는 앞 파일이 이미 만들었을 수 있다). 그 회차는 beforeEach가 치운다
  if (!ok(await api.get('/api/agents/lead', owner)).lead)
    ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '대표를 만드는 첫 대화',
      }),
      201,
    );
});
after(() => api.close());

/** 이 테스트의 일만 빌려 가게 앞 테스트가 남긴 일을 치운다 */
beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('러너는 고르지 않는다 (R7, 2026-12-16)', () => {
  test('runnerId를 보내면 만들기 · 고치기 모두 400', async () => {
    const made = await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `옛 화면 ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
      runnerId: runnerIds.mine,
    });
    assert.equal(made.status, 400, made.text);
    const a = await agent('옛 화면');
    assert.equal((await patch(a.id, { runnerId: runnerIds.mine })).status, 400);
    assert.equal((await patch(a.id, { runnerId: null })).status, 400);
    assert.equal('runnerId' in (await current(a.id)), false, '목록에도 없다');
  });

  test('에이전트의 일은 아무 러너나 빌린다. 러너에게 bound는 가지 않는다', async () => {
    const a = await agent('아무 러너');
    const t = await task(a.id);
    const server = await jobs(tokens.server as string);
    assert.deepEqual(
      server.map((j) => j.task.id),
      [t.id],
    );
    assert.equal('bound' in (server[0]?.agent ?? {}), false);
  });
});

describe('모델 · 생각 강도 (2차 7단계)', () => {
  test('정한 값은 목록 · 설정 판에 남고 일과 함께 러너에게 간다. 비우면 CLI의 기본', async () => {
    const a = await agent('강도', { model: 'opus', effort: 'max' });
    assert.deepEqual([a.model, a.effort], ['opus', 'max']);
    await task(a.id);
    const [job] = await jobs(tokens.mine as string);
    assert.deepEqual([job?.agent?.model, job?.agent?.effort], ['opus', 'max']);
    const cleared = ok(await patch(a.id, { model: '', effort: '' }));
    assert.deepEqual([cleared.model, cleared.effort], ['', '']);
    const [first] = await db.sql<{ settings: Json }[]>`
      SELECT settings FROM task.agent_revisions WHERE agent_id = ${a.id} AND revision = 1`;
    assert.equal(first?.settings.effort, 'max');
  });

  test('도구가 받지 않는 강도 · 설정 파일에 못 쓰는 모델 이름은 422', async () => {
    const a = await agent('강도 규칙', { effort: 'max' });
    assert.equal((await patch(a.id, { tool: 'codex' })).status, 422, 'Codex는 max가 없다');
    assert.equal((await patch(a.id, { model: 'opus "x"' })).status, 422);
    assert.equal((await patch(a.id, { effort: 'huge' })).status, 422);
    ok(await patch(a.id, { tool: 'codex', effort: 'high' }));
  });
});
