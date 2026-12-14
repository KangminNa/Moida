import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { Database, OutboxWorker, SystemActor } from '../../platform';
import { ChatUpdateService } from '../chat/chat-update.service';

// 나누기 (2026-12-14 Moda 하나): split의 to_agent_id를 비우면 서버가 Moda 자신을 하나 더 띄워 맡긴다 (나눈 것들은 나란히 돈다).
// to_agent_id를 적으면 그 에이전트(바깥 에이전트 등)에게. role은 없다 (400). 대화의 일이 하위 작업을 기다리기 시작하면
// 나눠 맡긴 계획이 판단 소식(decision.planned)으로 남는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let busy: Json;
let idle: Json;
/** 이 파일 동안 멈춰 둔 다른 에이전트 (끝나면 되돌린다) */
let paused: string[] = [];
/** 대표 Moda의 id */
let leadId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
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

async function agentsOf(parentId: string): Promise<Map<string, string>> {
  const rows = await db.sql`SELECT title, agent_id FROM task.tasks WHERE parent_id = ${parentId}`;
  return new Map(rows.map((r) => [String(r.title), String(r.agent_id)]));
}

const newWorker = async (name: string) =>
  ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `${name} ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
    }),
    201,
  );

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '나누기', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'assign-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'assign-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  busy = await newWorker('바쁜 에이전트');
  idle = await newWorker('한가한 에이전트');
  // 대화를 열면 대표가 생긴다 (AgentEdit.lead). 옛 역할 에이전트는 없다 (LeadOnly)
  await turnOf('대표 만들기');
  leadId = String((ok(await api.get('/api/agents/lead', owner)).lead as Json).id);
  const [left] = await db.sql`
    SELECT count(*)::int AS n FROM task.agents WHERE preset IS NOT NULL AND NOT lead AND deleted_at IS NULL`;
  assert.equal(left?.n, 0, '역할 에이전트 없음');
  // 앞 파일이 만든 에이전트는 이 파일 동안 멈춘다
  paused = (
    await db.sql`
      UPDATE task.agents SET status = 'paused'
      WHERE NOT lead AND deleted_at IS NULL AND status <> 'paused' AND id NOT IN (${busy.id}, ${idle.id})
      RETURNING id`
  ).map((r) => String(r.id));
});

after(async () => {
  if (paused.length > 0)
    await db.sql`UPDATE task.agents SET status = 'active' WHERE id IN ${db.sql(paused)}`;
  await db.sql`UPDATE task.agents SET deleted_at = now() WHERE id IN (${busy.id}, ${idle.id})`;
  await api.close();
});

beforeEach(async () => {
  await drain();
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('나누기 (2026-12-14 Moda 하나)', () => {
  const sub = (title: string, more: Json = {}) => ({
    request_id: title,
    title,
    instruction: `${title}를 해 주세요`,
    ...more,
  });

  test('to_agent_id를 비우면 모두 Moda 자신에게, 대화에 나눠 맡긴 계획이 판단으로 남는다', async () => {
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '여행 준비를 나눠서 해 줘',
      }),
      201,
    );
    const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
    const turn = jobs.find((j) => j.task.payload.chat?.chatId === chat.id) as Json;
    assert.ok(turn, '회차를 빌리지 못했다');
    const delegated = await tool(turn.run_token, 'split', {
      subtasks: [sub('숙소'), sub('교통'), sub('일정', { after: ['숙소'] })],
    });
    assert.equal(delegated.ok, true, delegated.text);
    const made = await agentsOf(turn.task.id);
    assert.equal(made.get('숙소'), leadId);
    assert.equal(made.get('교통'), leadId, '나눈 것도 Moda');
    const [held] = await db.sql`SELECT payload FROM task.tasks WHERE id = ${turn.task.id}`;
    const later = (held as Json).payload.afterOrders[0].order;
    assert.equal(later.to_agent_id, leadId, '앞 단계 뒤의 일도 Moda');

    await drain();
    const room = ok(await api.get(`/api/chats/${chat.id}`, owner));
    const plans = room.news.filter((n: Json) => n.kind === 'decision' && n.decision?.planned);
    assert.equal(plans.length, 1, JSON.stringify(room.news));
    const [plan] = plans;
    assert.equal(plan.text, '일 3개를 나눠 맡김');
    assert.deepEqual(
      // 같은 때 만든 하위 작업끼리의 순서는 정해져 있지 않다
      plan.decision.plan.map((p: Json) => [p.title, p.after]).sort(),
      [
        ['교통', false],
        ['숙소', false],
        ['일정', true],
      ],
    );

    // 같은 이벤트를 다시 받아도 계획 판단은 하나
    await api.service(ChatUpdateService).notePlan(new SystemActor(), turn.task.id);
    await drain();
    const again = ok(await api.get(`/api/chats/${chat.id}`, owner));
    assert.equal(
      again.news.filter((n: Json) => n.kind === 'decision' && n.decision?.planned).length,
      1,
    );
  });

  test('to_agent_id를 적으면 그 에이전트에게', async () => {
    const turn = await turnOf('정해서 맡겨 줘');
    const delegated = await tool(turn.run_token, 'split', {
      subtasks: [sub('지정', { to_agent_id: busy.id }), sub('나눔')],
    });
    assert.equal(delegated.ok, true, delegated.text);
    const made = await agentsOf(turn.task.id);
    assert.equal(made.get('지정'), busy.id);
    assert.equal(made.get('나눔'), leadId);
  });

  test('role은 400, 없앤 종류는 거절한다', async () => {
    const turn = await turnOf('틀리게 맡겨 줘');
    const unknown = await tool(turn.run_token, 'split', {
      subtasks: [sub('일', { role: 'writer' })],
    });
    assert.equal(unknown.ok, false);
    assert.match(unknown.text, /role/);
    // 없앤 종류(draft_post, 작업장 W4a에 지움)는 맡기지 못한다
    const closed = await tool(turn.run_token, 'split', {
      subtasks: [sub('초안', { kind: 'draft_post' })],
    });
    assert.equal(closed.ok, false);
    assert.match(closed.text, /draft_post|kind/);
    assert.equal((await agentsOf(turn.task.id)).size, 0);
  });
});
