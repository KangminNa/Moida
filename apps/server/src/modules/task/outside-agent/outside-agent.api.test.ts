import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database } from '../../platform';

// 바깥 에이전트 (2026-12-11 O1, docs/운영.md 13.8): 관리자만 붙이고 고친다. 길은 API → MCP → 브라우저(켰을 때만).
// Moda는 outside 일을 바깥 에이전트에게만 맡기고, 바깥 에이전트에게는 outside 일만 맡긴다.
// 길이 없거나 하루 한도를 넘으면 거절. outside 일은 할 줄 안다고 알린 러너(next_jobs의 outside)만 빌린다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, text: JSON.stringify(result.content) }
    : { ok: true, ...(result.structuredContent ?? {}) };
}

/** 대화 하나를 열고 대표의 회차를 빌린다 */
async function turnOf(message: string): Promise<Json> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message }),
    201,
  );
  const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
  const turn = jobs.find((j) => j.task.payload.chat?.chatId === chat.id) as Json;
  assert.ok(turn, '회차를 빌리지 못했다');
  return turn;
}

const create = (body: Json) =>
  api.request('POST', '/api/outside-agents', owner, {
    requestId: randomUUID(),
    name: `Duet ${randomUUID().slice(0, 6)}`,
    tool: 'claude',
    service: 'claude_duet',
    ...body,
  });

const sub = (title: string, more: Json = {}) => ({
  request_id: randomUUID(),
  title,
  instruction: `${title}를 해 주세요`,
  ...more,
});

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '바깥', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'outside-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'outside-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});

after(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await api.close();
});

describe('바깥 에이전트 붙이기 (O1)', () => {
  test('관리자만 · 에이전트와 함께 만든다 · 브라우저 길은 사이트가 있어야 · 고른 MCP는 이 공간의 것', async () => {
    assert.equal((await api.get('/api/outside-agents')).status, 403);
    const body = {
      requestId: randomUUID(),
      name: 'Duet 방문자',
      tool: 'claude',
      service: 'claude_duet',
    };
    assert.equal((await api.request('POST', '/api/outside-agents', undefined, body)).status, 403);

    const requestId = randomUUID();
    const made = ok(await create({ requestId }), 201);
    assert.equal(made.service, 'claude_duet');
    assert.equal(made.browserOn, false);
    assert.equal(made.privateRefs, false);
    assert.equal(made.dailyMax, 20);
    assert.equal(made.path, null, '길이 없다');
    assert.equal(made.used, 0);
    const again = ok(await create({ requestId }), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 것');
    const [agent] = await db.sql`SELECT name, tool FROM task.agents WHERE id = ${made.agentId}`;
    assert.equal(agent?.name, made.name);

    assert.equal((await create({ service: 'copilot' })).status, 422);
    assert.equal((await create({ browserOn: true })).status, 422, '사이트 없이 브라우저 길');
    assert.equal((await create({ externalToolId: randomUUID() })).status, 404);

    const siteId = randomUUID();
    const edited = ok(
      await api.request('PATCH', `/api/outside-agents/${made.id}`, owner, {
        version: made.version,
        siteId,
        browserOn: true,
        dailyMax: 3,
      }),
    );
    assert.deepEqual(edited.path, { kind: 'browser', ref: siteId });
    assert.equal(edited.dailyMax, 3);
    const stale = await api.request('PATCH', `/api/outside-agents/${made.id}`, owner, {
      version: made.version,
      dailyMax: 5,
    });
    assert.equal(stale.status, 409);
    const listed = ok(await api.get('/api/outside-agents', owner));
    assert.ok(listed.items.some((i: Json) => i.id === made.id));
  });
});

describe('바깥 에이전트에게 맡기기 (O1)', () => {
  test('outside 일 ⇔ 바깥 에이전트 · 길 · 하루 한도, 빌리기는 outside를 알린 러너만', async () => {
    const noPath = ok(await create({}), 201);
    const duet = ok(await create({ siteId: randomUUID(), browserOn: true, dailyMax: 1 }), 201);
    const turn = await turnOf('바깥 에이전트에게 물어봐');
    const token = turn.run_token as string;

    const general = await tool(token, 'split', {
      subtasks: [sub('일반 일', { to_agent_id: duet.agentId })],
    });
    assert.equal(general.ok, false);
    assert.match(general.text, /outside 일만/);

    const loose = await tool(token, 'split', {
      subtasks: [sub('담당 없는 바깥 일', { kind: 'outside' })],
    });
    assert.equal(loose.ok, false);
    assert.match(loose.text, /바깥 에이전트에게만/);

    const blocked = await tool(token, 'split', {
      subtasks: [sub('길 없는 바깥 일', { kind: 'outside', to_agent_id: noPath.agentId })],
    });
    assert.equal(blocked.ok, false);
    assert.match(blocked.text, /브라우저 길이 꺼져/);

    const twice = await tool(token, 'split', {
      subtasks: [
        sub('바깥 일 하나', { kind: 'outside', to_agent_id: duet.agentId }),
        sub('바깥 일 둘', { kind: 'outside', to_agent_id: duet.agentId }),
      ],
    });
    assert.equal(twice.ok, false);
    assert.match(twice.text, /하루 한도\(1번\)/);

    const done = await tool(token, 'split', {
      subtasks: [sub('바깥 일', { kind: 'outside', to_agent_id: duet.agentId })],
    });
    assert.equal(done.ok, true, done.text);
    const [child] = await db.sql`
      SELECT id, kind, agent_id FROM task.tasks WHERE parent_id = ${turn.task.id} AND kind = 'outside'`;
    assert.equal(child?.agent_id, duet.agentId);
    const used = ok(await api.get('/api/outside-agents', owner)).items.find(
      (i: Json) => i.id === duet.id,
    );
    assert.equal(used.used, 1);

    // 알리지 않은 러너는 outside 일을 빌리지 않는다
    const plain: Json[] = (await tool(runner, 'next_jobs', { limit: 10 })).jobs ?? [];
    assert.ok(!plain.some((j) => j.task.id === child?.id), 'outside를 알리지 않은 러너');
    const able: Json[] = (await tool(runner, 'next_jobs', { limit: 10, outside: true })).jobs ?? [];
    const job = able.find((j) => j.task.id === child?.id);
    assert.ok(job, 'outside를 알린 러너가 빌린다');
    assert.equal(job.task.kind, 'outside');
  });

  test('담당 없는 일은 바깥 에이전트가 집지 않는다', async () => {
    const duet = ok(await create({ siteId: randomUUID(), browserOn: true }), 201);
    // 다른 에이전트를 모두 멈추면 담당 없는 일을 맡을 에이전트가 바깥 에이전트뿐이다
    const paused = (
      await db.sql`
        UPDATE task.agents SET status = 'paused'
        WHERE NOT lead AND deleted_at IS NULL AND status <> 'paused' AND id <> ${duet.agentId}
        RETURNING id`
    ).map((r) => String(r.id));
    try {
      const made = ok(
        await api.request('POST', '/api/tasks', owner, {
          requestId: randomUUID(),
          kind: 'general',
          title: '담당 없는 일',
          instruction: '아무나 해 주세요',
        }),
        201,
      );
      const jobs: Json[] =
        (await tool(runner, 'next_jobs', { limit: 10, outside: true })).jobs ?? [];
      // 담당 없는 일은 Moda가 집을 수 있다 (2026-12-14). 바깥 에이전트로는 가지 않는다
      assert.ok(
        !jobs.some((j) => j.task.id === made.id && j.agent?.id === duet.agentId),
        '바깥 에이전트가 집지 않는다',
      );
    } finally {
      if (paused.length > 0)
        await db.sql`UPDATE task.agents SET status = 'active' WHERE id IN ${db.sql(paused)}`;
    }
  });
});
