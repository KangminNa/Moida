import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 끝까지 모드 (2026-12-11, docs/운영.md 13.7): 프로젝트에 목표와 끝 조건을 걸면 Moda가 대화 하나에서 회차를 이어 돈다.
// 회차가 가라앉을 때마다(검토 루프 한 바퀴 뒤) 서버가 끝 조건을 따져 다음 회차 · 통과 · 멈춤을 정한다. 관리자만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;
const mark = randomUUID().slice(0, 8);

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '로그인', score: 5, ok: true, note: '확인함' }],
  fixes: [],
  skip: [],
});

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent ?? {};
}

const newProject = async (slug: string) =>
  ok(
    await api.request('POST', '/api/projects', owner, {
      requestId: randomUUID(),
      name: `끝까지 ${slug}`,
      slug: `${slug}-${mark}`,
      repoId: randomUUID(),
    }),
    201,
  );
const newItem = async (projectId: string) =>
  ok(
    await api.request('POST', `/api/projects/${projectId}/work-items`, owner, {
      requestId: randomUUID(),
      title: '로그인 오류',
      kind: 'bug',
    }),
    201,
  );
const start = (projectId: string, body: Json) =>
  api.request('POST', `/api/projects/${projectId}/runs`, owner, {
    requestId: randomUUID(),
    goal: '로그인 오류를 끝까지 고친다',
    done: [{ kind: 'work_items' }, { kind: 'review', items: ['로그인이 된다'] }],
    ...body,
  });
const detail = async (id: string) => ok(await api.get(`/api/project-runs/${id}`, owner));

/** 이 대화의 일 하나를 빌린다: turn 회차 · review 검토 · accept 대표 확인 */
async function job(chatId: string, kind: 'turn' | 'review' | 'accept'): Promise<Json> {
  const { jobs } = (await tool(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
  const found = jobs.find((j) => {
    const chat = j.task.payload.chat as Json | undefined;
    if (chat?.chatId !== chatId) return false;
    if (kind === 'accept') return chat.accept === true;
    if (kind === 'review') return chat.review === true && chat.accept !== true;
    return chat.review !== true;
  });
  assert.ok(found, `${kind} 일이 빌려지지 않았다: ${jobs.map((j) => j.task.title).join(', ')}`);
  return found;
}

const done = async (on: Json, text: string) => {
  await tool(runner, 'submit_result', {
    task_id: on.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  await drain();
};

/** 회차 하나를 끝까지: 회차 → 검토 → 대표 확인 (모두 통과). 돌려주는 것은 그 회차의 일 */
async function round(chatId: string, answer = '고쳤어요'): Promise<Json> {
  const turn = await job(chatId, 'turn');
  await done(turn, answer);
  await done(await job(chatId, 'review'), PASS);
  await done(await job(chatId, 'accept'), PASS);
  return turn;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '끝까지', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'project-run-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'project-run-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '대표' }),
    201,
  );
  const { lead } = ok(await api.get('/api/agents/lead', owner));
  await api.request('PATCH', `/api/agents/${lead.id}`, owner, {
    reviewerId: null,
    version: lead.version,
  });
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'reviewer'`;
});

after(async () => {
  await api.close();
});

beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
});

describe('끝까지 모드', () => {
  test('방문자는 보지도 시작하지도 못한다', async () => {
    const project = await newProject('visitor');
    assert.equal((await api.get(`/api/projects/${project.id}/runs`)).status, 403);
    const res = await api.request('POST', `/api/projects/${project.id}/runs`, undefined, {
      requestId: randomUUID(),
      goal: 'x',
      done: [{ kind: 'work_items' }],
    });
    assert.equal(res.status, 403, '쿠키 없는 쓰기는 같은 출처 검사에서 막힌다');
  });

  test('끝 조건: 기계로 따지는 조건이 하나는 있어야 하고, 아직 따지지 못하는 조건은 받지 않는다', async () => {
    const project = await newProject('rules');
    const onlyReview = await start(project.id, { done: [{ kind: 'review', items: ['된다'] }] });
    assert.equal(onlyReview.status, 422, onlyReview.text);
    assert.match(onlyReview.text, /기계로 따지는 조건/);
    const later = await start(project.id, {
      done: [{ kind: 'work_items' }, { kind: 'command', name: 'test' }],
    });
    assert.equal(later.status, 422, later.text);
    assert.match(later.text, /command는 아직 따지지 못해요/);
    assert.equal((await start(project.id, { done: [] })).status, 422);
    assert.equal((await start(project.id, { budget: { turns: 0 } })).status, 400);
  });

  test('회차마다 서버가 따지고, 남은 조건이 있으면 카드 대신 다음 회차, 모두 통과하면 끝', async () => {
    const project = await newProject('loop');
    const item = await newItem(project.id);
    const requestId = randomUUID();
    const run = ok(await start(project.id, { requestId }), 201);
    assert.deepEqual([run.status, run.turns, run.budget], ['running', 0, { hours: 8, turns: 20 }]);
    // 같은 requestId는 처음 것, 도는 동안 새로 시작하면 409
    assert.equal(ok(await start(project.id, { requestId }), 201).id, run.id);
    const again = await start(project.id, {});
    assert.equal(again.status, 409, again.text);

    const first = await round(run.chatId);
    assert.match(first.instruction, /# 끝까지 모드: 로그인 오류를 끝까지 고친다/);
    assert.match(first.instruction, /- 프로젝트의 일감 모두 끝\n- 검토 통과: 로그인이 된다/);
    let now = await detail(run.id);
    assert.deepEqual([now.status, now.turns, now.checks.length], ['running', 1, 1]);
    assert.deepEqual(
      now.checks[0].results.map((r: Json) => `${r.kind}:${r.ok}`),
      ['work_items:false', 'review:true'],
    );
    const chat = ok(await api.get(`/api/chats/${run.chatId}`, owner));
    assert.equal(chat.card, null, '끝나지 않았으면 카드가 없다');

    // 다음 회차는 서버가 연다 (fixBy run): 따진 결과와 남은 예산이 실린다
    await db.sql`UPDATE task.work_items SET status = 'done', closed_at = now() WHERE id = ${item.id}`;
    const second = await round(run.chatId);
    assert.equal(second.task.payload.chat.fixBy, 'run');
    assert.match(second.instruction, /# 끝까지 모드 2회차 \(모두 20회차/);
    assert.match(
      second.instruction,
      /- \[아직\] 프로젝트의 일감 모두 끝: 남은 일감 1\/1: 로그인 오류/,
    );
    now = await detail(run.id);
    assert.deepEqual([now.status, now.turns, now.stopReason], ['passed', 2, null]);
    assert.ok(now.endedAt);
    const list = ok(await api.get(`/api/projects/${project.id}/runs`, owner));
    assert.equal(list.items[0].id, run.id);
    // 끝났으니 새로 시작할 수 있다
    ok(await start(project.id, {}), 201);
  });

  test('회차 예산에 닿으면 멈춘다', async () => {
    const project = await newProject('budget');
    await newItem(project.id);
    const run = ok(await start(project.id, { budget: { turns: 1 } }), 201);
    await round(run.chatId);
    const now = await detail(run.id);
    assert.deepEqual([now.status, now.stopReason, now.turns], ['stopped', 'budget_turns', 1]);
  });

  test('관리자가 멈추면 도는 회차를 거두고, 판이 다르면 409', async () => {
    const project = await newProject('stop');
    await newItem(project.id);
    const run = ok(await start(project.id, {}), 201);
    const turn = await job(run.chatId, 'turn');
    const stale = await api.request('POST', `/api/project-runs/${run.id}/stop`, owner, {
      version: run.version + 1,
    });
    assert.equal(stale.status, 409, stale.text);
    const stopped = ok(
      await api.request('POST', `/api/project-runs/${run.id}/stop`, owner, {
        version: run.version,
      }),
    );
    assert.deepEqual([stopped.status, stopped.stopReason], ['stopped', 'human']);
    const [task] = await db.sql`SELECT status FROM task.tasks WHERE id = ${turn.task.id}`;
    assert.equal(task?.status, 'cancelled');
  });
});
