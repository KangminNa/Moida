import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// API 키 로그인 · 가격표 · 비용 보기 (2026-12-01). 키는 어느 응답에도 다시 나오지 않고, 러너만 방식과 함께 받는다.
// 비용은 러너가 보낸 실행 사용량(run_usage) × 가격표, CLI가 알린 비용은 그대로.

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;

const anthropicKey = (): string => `sk-ant-api03-${randomUUID().replaceAll('-', '')}`;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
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

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  // 기기 연결은 사이트 주소를 본다 (ai-login.api.test와 같이)
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '비용', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'cost-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as {
    devices: { id: string; name: string; version: number }[];
  };
  const device = devices.find((d) => d.name === 'cost-runner');
  ok(
    await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
      scopes: ['run'],
      version: device?.version,
    }),
  );
});

beforeEach(async () => {
  await db.sql`DELETE FROM task.ai_logins`;
  await db.sql`DELETE FROM task.ai_prices`;
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

after(async () => {
  // 뒤 파일이 구독 로그인 · 사용률을 본다
  await db.sql`DELETE FROM task.ai_logins`;
  await db.sql`DELETE FROM task.plan_usage`;
  await api.close();
});

describe('API 키 로그인', () => {
  test('방문자는 넣지 못하고, 모양이 틀리면 400이며 값을 문구에 넣지 않는다', async () => {
    const key = anthropicKey();
    const visitor = await api.request('PUT', '/api/ai/claude/key', TestUser.visitor, {
      token: key,
    });
    assert.equal(visitor.status, 403);
    const wrong = await api.request('PUT', '/api/ai/claude/key', owner, { token: 'sk-nope' });
    assert.equal(wrong.status, 400, wrong.text);
    assert.equal(wrong.text.includes('sk-nope'), false);
  });

  test('넣으면 방식이 api_key이고 만료가 없다. 키는 응답 · 목록에 없고, 러너는 방식과 함께 받는다', async () => {
    const key = anthropicKey();
    const saved = ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: key }));
    assert.equal(saved.method, 'api_key');
    assert.equal(saved.expiresAt, null);
    const list = ok(await api.get('/api/ai', owner));
    assert.equal(JSON.stringify(list).includes(key), false);

    const { ok: done, body } = await tool(runner, 'ai_login', { tool: 'claude' });
    assert.equal(done, true, JSON.stringify(body));
    assert.equal(body.token, key);
    assert.equal(body.method, 'api_key');
  });

  test('구독 토큰을 다시 넣으면 구독 로그인으로 돌아간다. API 키 로그인은 되돌려 쓰지 않는다', async () => {
    ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: anthropicKey() }));
    const back = ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    assert.equal(back.method, 'subscription');
    assert.notEqual(back.expiresAt, null);
  });

  test('엔진 목록이 API 키의 이름 · 앞부분을 알린다', async () => {
    const { engines } = ok(await api.get('/api/ai/engines', owner)) as { engines: Json[] };
    const claude = engines.find((e) => e.name === 'claude');
    assert.deepEqual(claude?.apiKey, { label: 'Anthropic API 키', prefix: 'sk-ant-api' });
  });
});

describe('가격표', () => {
  test('방문자 · 기기는 못 보고, 관리자가 넣고 바꾸고 지운다', async () => {
    assert.equal((await api.get('/api/ai/prices')).status, 403);
    const writer = await api.writeDevice(owner, 'price-writer');
    const byDevice = await api.request(
      'PUT',
      '/api/ai/prices/claude',
      TestUser.visitor,
      { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
      { authorization: `Bearer ${writer}` },
    );
    assert.notEqual(byDevice.status, 200);
    assert.equal(
      (await db.sql`SELECT 1 FROM task.ai_prices`).length,
      0,
      'write 기기는 가격을 넣지 못한다',
    );
    const put = (body: Json) => api.request('PUT', '/api/ai/prices/claude', owner, body);
    const saved = ok(
      await put({ model: 'claude-sonnet', input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }),
    );
    assert.deepEqual(
      [saved.model, saved.input, saved.output, saved.cacheRead],
      ['claude-sonnet', 3, 15, 0.3],
    );
    ok(await put({ model: 'claude-sonnet', input: 4, output: 15, cacheRead: 0, cacheWrite: 0 }));
    const { prices } = ok(await api.get('/api/ai/prices', owner)) as { prices: Json[] };
    assert.deepEqual(
      prices.map((p) => p.input),
      [4],
    );
    assert.equal((await put({ input: -1, output: 1, cacheRead: 0, cacheWrite: 0 })).status, 400);
    assert.equal(
      (
        await api.request('PUT', '/api/ai/prices/nope', owner, {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
        })
      ).status,
      400,
    );
    ok(await api.request('DELETE', '/api/ai/prices/claude?model=claude-sonnet', owner), 204);
    assert.deepEqual((ok(await api.get('/api/ai/prices', owner)) as { prices: Json[] }).prices, []);
  });
});

describe('실행 사용량 → 이번 달 비용', () => {
  test('러너가 보낸 합을 덮어쓰고, CLI 비용 · 가격표로 API 키와 구독(참고)을 나눠 보인다', async () => {
    ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: anthropicKey() }));
    ok(
      await api.request('PUT', '/api/ai/prices/claude', owner, {
        input: 1,
        output: 2,
        cacheRead: 0,
        cacheWrite: 0,
      }),
    );
    const agent = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `비용 ${randomUUID().slice(0, 6)}`,
        tool: 'claude',
      }),
      201,
    );
    const task = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: agent.id,
        instruction: '써 주세요',
      }),
      201,
    );
    const leased = await tool(runner, 'next_jobs', { limit: 5, tools: ['claude'] });
    assert.equal(leased.ok, true, JSON.stringify(leased.body));
    assert.ok((leased.body.jobs as Json[]).some((j) => (j.task as Json).id === task.id));
    const report = (usage: Json) =>
      tool(runner, 'report_progress', { task_id: task.id, events: [], run_usage: usage });
    // 같은 실행의 합을 두 번 보내도 한 줄 (덮어쓰기)
    assert.equal(
      (await report({ method: 'api_key', input_tokens: 500_000, output_tokens: 0 })).ok,
      true,
    );
    const second = await report({
      method: 'api_key',
      model: 'claude-sonnet-4-5',
      input_tokens: 1_000_000,
      output_tokens: 500_000,
    });
    assert.equal(second.ok, true, JSON.stringify(second.body));
    const rows =
      await db.sql`SELECT input_tokens, method FROM task.run_usage WHERE task_id = ${task.id as string}`;
    assert.deepEqual(
      rows.map((r) => [Number(r.input_tokens), r.method]),
      [[1_000_000, 'api_key']],
    );

    const { cost } = ok(await api.get('/api/usage', owner)) as { cost: Json };
    // $1 × 1M 입력 + $2 × 0.5M 출력 = $2
    assert.equal(cost.apiKeyUsd, 2);
    assert.equal(cost.prices, 1);
    const line = (cost.byAgent as Json[]).find((a) => a.agentId === agent.id);
    assert.equal(line?.apiKeyUsd, 2);

    // 모양이 틀린 합은 보고 전체를 거절한다 (러너가 고쳐 보낸다)
    assert.equal((await report({ method: 'free', input_tokens: 1 })).ok, false);
  });

  test('대화의 비용: 관리자만, 대화의 일이 없으면 0이고 id 모양이 틀리면 400', async () => {
    const id = randomUUID();
    assert.equal((await api.get(`/api/usage/chats/${id}`, TestUser.visitor)).status, 403);
    const empty = ok(await api.get(`/api/usage/chats/${id}`, owner));
    assert.deepEqual(empty, {
      runs: 0,
      apiKeyUsd: 0,
      subscriptionUsd: 0,
      unpricedRuns: 0,
      turns: [],
    });
    assert.equal((await api.get('/api/usage/chats/nope', owner)).status, 400);
  });

  test('API 키로 도는 엔진은 구독 사용률로 쉬지 않는다', async () => {
    const agent = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `쉼 ${randomUUID().slice(0, 6)}`,
        tool: 'claude',
        planStopPercent: 50,
      }),
      201,
    );
    await db.sql`
      INSERT INTO task.plan_usage (space_id, tool, period, percent, resets_at, seen_at)
      SELECT space_id, 'claude', 'five_hour', 90, now() + interval '1 hour', now()
      FROM task.agents WHERE id = ${agent.id as string}
      ON CONFLICT (space_id, tool, period) DO UPDATE SET percent = 90, resets_at = EXCLUDED.resets_at`;
    const holding = async () =>
      (ok(await api.get('/api/usage', owner)).agents as Json[]).find((a) => a.id === agent.id)
        ?.holding as boolean;
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    assert.equal(await holding(), true);
    ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: anthropicKey() }));
    assert.equal(await holding(), false);
  });
});
