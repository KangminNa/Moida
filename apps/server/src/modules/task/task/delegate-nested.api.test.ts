import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database, OutboxWorker } from '../../platform';

// 에이전트도 맡긴다 (2026-11-28 사용자 "일이 또 필요하면 에이전트를 사용할 수 있도록"): 위임받은 에이전트가 다른 에이전트에게 하위 작업을
// 맡기고, 결과를 받으면 깨어나 마무리한다. 자기 자신 · 대표에게는 맡기지 않고, 위에서 받은 일을 되돌려 맡기거나 받은 지시를
// 통째로 넘기지 않는다. 위임받은 일의 한도는 대표보다 작고 깊이는 3까지다.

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

describe('에이전트도 맡긴다 (2026-11-28)', () => {
  test('에이전트 → 에이전트 → 에이전트: 자기 · 대표 · 되돌려 맡기기 · 통째로 넘기기 · 깊이를 막고, 결과로 깨어난다', async () => {
    const lead = await leadAgent();
    const [a, b, c] = [await newAgent('조사'), await newAgent('정리'), await newAgent('그림')];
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
    const big = '시장 조사를 해 주세요';
    assert.equal(
      (
        await tool(String(top.run_token), 'delegate_task', {
          subtasks: [order(a, big)],
        })
      ).ok,
      true,
    );

    // 깊이 1의 에이전트: 에이전트 목록에 자기 자신 · 대표가 없고, 위임받은 일의 라운드는 2
    const aJob = await takeOne();
    assert.equal((aJob.agent as Json).id, a.id);
    const team = (aJob.team as Json[]).map((m) => m.agent_id);
    assert.ok(team.includes(b.id) && !team.includes(a.id) && !team.includes(lead.id));
    assert.equal(aJob.rounds_left, 2);
    const aToken = String(aJob.run_token);
    assert.match(
      refusal(await tool(aToken, 'delegate_task', { subtasks: [order(a, '작은 일')] })),
      /자기 자신/,
    );
    assert.match(
      refusal(await tool(aToken, 'delegate_task', { subtasks: [order(lead, '작은 일')] })),
      /대표/,
    );
    assert.match(
      refusal(await tool(aToken, 'delegate_task', { subtasks: [order(b, big)] })),
      /그대로 넘기지/,
    );
    const four = [1, 2, 3, 4].map((n) => order(b, `작은 일 ${n}`));
    assert.match(refusal(await tool(aToken, 'delegate_task', { subtasks: four })), /1~3개/);
    const small = '경쟁사 세 곳의 가격만 모아 주세요';
    assert.equal((await tool(aToken, 'delegate_task', { subtasks: [order(b, small)] })).ok, true);
    assert.equal((await getTask(aJob.task && (aJob.task as Json).id)).status, 'waiting');

    // 깊이 2: 위에서 a가 같은 지시로 받은 일을 a에게 되돌려 맡기지 못한다
    const bJob = await takeOne();
    const bToken = String(bJob.run_token);
    assert.match(
      refusal(await tool(bToken, 'delegate_task', { subtasks: [order(a, big)] })),
      /되돌려/,
    );
    const tiny = '첫 회사의 가격표 주소만 찾아 주세요';
    assert.equal((await tool(bToken, 'delegate_task', { subtasks: [order(c, tiny)] })).ok, true);

    // 깊이 3: 더 맡길 수 없다 (에이전트 목록도 없다)
    const cJob = await takeOne();
    assert.deepEqual(cJob.team, []);
    assert.equal(cJob.rounds_left, 0);
    assert.match(
      refusal(
        await tool(String(cJob.run_token), 'delegate_task', { subtasks: [order(a, '더 작은 일')] }),
      ),
      /3단계까지/,
    );

    // 결과가 오면 맡긴 에이전트가 깨어나 하위 결과를 받는다
    const done = await tool(runner, 'submit_result', {
      task_id: (cJob.task as Json).id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '주소: https://example.com/pricing' },
    });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    await drain();
    assert.equal((await getTask((bJob.task as Json).id)).status, 'queued');
    const bAgain = await takeOne();
    assert.equal((bAgain.task as Json).id, (bJob.task as Json).id);
    const results = bAgain.subtask_results as Json[];
    assert.equal(results.length, 1);
    assert.match(String(results[0]?.text ?? JSON.stringify(results[0])), /example\.com/);
  });
});
