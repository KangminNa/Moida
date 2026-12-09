import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database, OutboxWorker } from '../../platform';

// 위임은 Moda → 역할 에이전트 한 층 (2026-12-08 설계 먼저, 2026-11-28 "에이전트도 맡긴다"를 바꿈): Moda는 자기 자신에게 맡기지 않고,
// 맡은 에이전트는 다시 맡기지 못한다 (러너에 에이전트 목록도 싣지 않는다). 결과가 오면 Moda가 깨어나 하위 결과를 받는다.
// 코드 일만 경로를 나눠 한 번 더 맡긴다 (code-scope 시험).

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let db: Database;
let worker: OutboxWorker;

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
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: result.structuredContent ?? {} };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

const newAgent = async (name: string) =>
  ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `${name} ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
      approvalActions: [],
    }),
    201,
  );

const closeOpen = async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
};

async function leadAgent(): Promise<Json> {
  const found = ok(await api.get('/api/agents/lead', owner)).lead as Json | null;
  if (found) return found;
  ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '대표를 만드는 첫 대화',
    }),
    201,
  );
  await closeOpen();
  return ok(await api.get('/api/agents/lead', owner)).lead as Json;
}

const getTask = async (id: unknown) => ok(await api.get(`/api/tasks/${id}`, owner));

/** 대기열의 일을 하나 빌린다 */
async function takeOne(): Promise<Json> {
  const { body } = await tool(runner, 'next_jobs', { limit: 1 });
  const [job] = body.jobs as Json[];
  assert.ok(job, '빌릴 일이 있어야 한다');
  return job;
}

const order = (agent: Json, instruction: string, more: Json = {}) => ({
  request_id: randomUUID(),
  to_agent_id: agent.id,
  title: `${agent.name}의 일`,
  instruction,
  ...more,
});

const refusal = (res: { ok: boolean; body: Json }) => {
  assert.equal(res.ok, false, JSON.stringify(res.body));
  return JSON.stringify(res.body);
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '겹위임', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'nested-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as {
    devices: { id: string; name: string; scopes: string[]; version: number }[];
  };
  const device = devices.find((d) => d.name === 'nested-runner');
  ok(
    await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
      scopes: [...(device?.scopes ?? []), 'run'],
      version: device?.version,
    }),
  );
});
after(async () => {
  await closeOpen();
  await api.close();
});
beforeEach(closeOpen);

describe('위임은 한 층 (2026-12-08)', () => {
  test('Moda → 역할 에이전트: 자기 자신에게는 못 맡기고, 맡은 일은 다시 맡기지 못하며, 결과로 Moda가 깨어난다', async () => {
    const lead = await leadAgent();
    const [a, b] = [await newAgent('조사'), await newAgent('정리')];
    ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: lead.id,
        kind: 'general',
        title: '큰 일',
        instruction: '큰 일을 나눠 해 주세요',
      }),
      201,
    );
    const top = await takeOne();
    const topToken = String(top.run_token);
    assert.match(
      refusal(await tool(topToken, 'delegate_task', { subtasks: [order(lead, '작은 일')] })),
      /자기 자신/,
    );
    const big = '시장 조사를 해 주세요';
    assert.equal((await tool(topToken, 'delegate_task', { subtasks: [order(a, big)] })).ok, true);
    assert.equal((await getTask((top.task as Json).id)).status, 'waiting');

    // 깊이 1: 에이전트 목록이 없고, 맡기려 하면 까닭과 함께 거절
    const aJob = await takeOne();
    assert.equal((aJob.agent as Json).id, a.id);
    assert.deepEqual(aJob.team, []);
    assert.match(
      refusal(
        await tool(String(aJob.run_token), 'delegate_task', { subtasks: [order(b, '작은 일')] }),
      ),
      /맡은 일은 다시 맡기지 않아요/,
    );

    // 결과가 오면 Moda가 깨어나 하위 결과를 받는다
    const done = await tool(runner, 'submit_result', {
      task_id: (aJob.task as Json).id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '주소: https://example.com/pricing' },
    });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    await drain();
    assert.equal((await getTask((top.task as Json).id)).status, 'queued');
    const topAgain = await takeOne();
    assert.equal((topAgain.task as Json).id, (top.task as Json).id);
    const results = topAgain.subtask_results as Json[];
    assert.equal(results.length, 1);
    assert.match(String(results[0]?.text ?? JSON.stringify(results[0])), /example\.com/);
  });
});
