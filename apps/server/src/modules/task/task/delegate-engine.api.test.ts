import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database } from '../../platform';

// 대표가 엔진을 고른다 (2026-11-28, 사용자 "코덱스랑 제미나이랑 코파일럿까지 등록해서 쓸 수 있을라나, 그땐 대표가
// 에이전트들을 어떻게 관리할라나"): delegate_task의 engine은 최근에 닿은 러너가 돌릴 수 있다고 알린 엔진만 받는다.
// 고른 엔진은 하위 작업의 payload.runtime.tool에 남고, 그 엔진을 돌리는 러너만 빌려 가며 일의 agent.tool이 그 엔진이다.
// 에이전트 목록에는 엔진별 최근 30일 성적과 지금 돌릴 수 있는지(live)가 실린다.

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let claudeRunner: string;
let geminiRunner: string;
let db: Database;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, text: result.content[0]?.text ?? '', body: {} as Json }
    : { ok: true, text: '', body: result.structuredContent ?? {} };
}

const closeOpen = async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
};

const newAgent = async (name: string) =>
  ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name,
      tool: 'claude',
      approvalActions: [],
    }),
    201,
  );

/** 러너 기기 하나 (run 권한) */
async function runnerDevice(name: string): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as {
    devices: { id: string; name: string; scopes: string[]; version: number }[];
  };
  const device = devices.find((d) => d.name === name);
  ok(
    await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
      scopes: [...(device?.scopes ?? []), 'run'],
      version: device?.version,
    }),
  );
  return token;
}

/** 이 러너가 돌릴 엔진을 알리며 일을 빌린다 (자기 로그인으로 도는 CLI) */
async function lease(token: string, engines: string[]): Promise<Json[]> {
  const {
    ok: done,
    body,
    text,
  } = await tool(token, 'next_jobs', {
    tools: engines,
    own_logins: engines,
    signin_tools: [],
  });
  assert.equal(done, true, text);
  return body.jobs as Json[];
}

const order = (agent: Json, more: Json = {}) => ({
  request_id: randomUUID(),
  to_agent_id: agent.id,
  title: `${agent.name}의 일`,
  instruction: '맡은 부분을 해 주세요',
  ...more,
});

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '엔진', siteUrl: api.baseUrl, version });
  claudeRunner = await runnerDevice('engine-claude-runner');
  geminiRunner = await runnerDevice('engine-gemini-runner');
});
after(async () => {
  await closeOpen();
  await api.close();
});
beforeEach(closeOpen);

describe('delegate_task의 engine', () => {
  test('돌릴 러너가 없는 엔진은 거절, 있으면 하위 작업의 runtime.tool로 남고 그 엔진의 러너가 빌린다', async () => {
    const manager = await newAgent('엔진 고르는 에이전트');
    const worker = await newAgent('엔진 받는 에이전트');
    // 옛 기록을 지운다: 이 파일의 러너만 최근에 닿은 것으로
    await db.sql`UPDATE task.runners SET engines = '{}'`;
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: manager.id,
        kind: 'general',
        title: '나눠서 하기',
        instruction: '에이전트에게 나눠 맡겨 주세요',
      }),
      201,
    );
    const [job] = (await lease(claudeRunner, ['claude'])).filter(
      (j) => (j.agent as Json).id === manager.id,
    );
    assert.ok(job, '맡기는 에이전트의 일을 빌린다');
    const token = String(job.run_token);
    // 에이전트 목록: 엔진별 성적과 지금 돌릴 수 있는지
    const member = (job.team as Json[]).find((m) => m.agent_id === worker.id) as Json;
    const claudeRow = (member.engines as Json[]).find((e) => e.engine === 'claude') as Json;
    assert.equal(claudeRow.live, true);
    assert.equal(
      (member.engines as Json[]).some((e) => e.engine === 'gemini'),
      false,
    );

    // 아직 gemini를 돌릴 러너가 없다
    const none = await tool(token, 'delegate_task', {
      subtasks: [order(worker, { engine: 'gemini' })],
    });
    assert.equal(none.ok, false);
    assert.match(none.text, /지금 gemini로 일할 러너가 없어요/);
    // 엔진 목록 밖의 이름
    const unknown = await tool(token, 'delegate_task', {
      subtasks: [order(worker, { engine: 'copilot' })],
    });
    assert.equal(unknown.ok, false);

    // gemini 러너가 닿는다 (빌릴 일은 없다)
    assert.deepEqual(await lease(geminiRunner, ['gemini']), []);
    const [noted] = await db.sql<{ engines: string[] }[]>`
      SELECT engines FROM task.runners WHERE engines @> ARRAY['gemini']`;
    assert.deepEqual(noted?.engines, ['gemini']);

    const sent = await tool(token, 'delegate_task', {
      subtasks: [
        order(worker, { engine: 'gemini', title: 'gemini로' }),
        order(worker, { engine: 'claude', title: '그대로' }),
      ],
    });
    assert.equal(sent.ok, true, sent.text);
    const rows = await db.sql<{ title: string; payload: Json }[]>`
      SELECT title, payload FROM task.tasks WHERE parent_id = ${String((job.task as Json).id)} ORDER BY title`;
    const byTitle = new Map(rows.map((r) => [r.title, r.payload]));
    assert.equal((byTitle.get('gemini로')?.runtime as Json | undefined)?.tool, 'gemini');
    // 에이전트의 도구와 같은 엔진은 적지 않는다
    assert.equal((byTitle.get('그대로')?.runtime as Json | undefined)?.tool, undefined);

    // claude만 도는 러너는 gemini 일을 빌리지 않는다
    const claudeJobs = await lease(claudeRunner, ['claude']);
    assert.deepEqual(
      claudeJobs.map((j) => (j.task as Json).title),
      ['그대로'],
    );
    const [geminiJob] = await lease(geminiRunner, ['gemini']);
    assert.equal((geminiJob?.task as Json | undefined)?.title, 'gemini로');
    const agent = geminiJob?.agent as Json;
    assert.equal(agent.tool, 'gemini');
    assert.equal(agent.model, '');
  });
});
