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
      commands: { test: 'pnpm test' },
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

/** 회차 아래에 끝난 코드 작업 하나 (칸 러너 대신): 러너가 보내는 result.checks · files 모양 그대로 */
async function codeDone(turn: Json, checks: Json[], files: string[]): Promise<void> {
  await db.sql`
    INSERT INTO task.tasks (space_id, parent_id, kind, title, status, finished_at, result)
    SELECT space_id, id, 'code', '코드 작업', 'done', now(), ${db.sql.json({ checks, files })}
    FROM task.tasks WHERE id = ${turn.task.id}`;
}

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
    const later = await start(project.id, { done: [{ kind: 'work_items' }, { kind: 'pr_ci' }] });
    assert.equal(later.status, 422, later.text);
    assert.match(later.text, /pr_ci는 아직 따지지 못해요/);
    const unknown = await start(project.id, { done: [{ kind: 'command', name: 'deploy' }] });
    assert.equal(unknown.status, 422, unknown.text);
    assert.match(unknown.text, /프로젝트 명령에 deploy이 없어요/);
    const noName = await start(project.id, { done: [{ kind: 'command' }] });
    assert.equal(noName.status, 422, noName.text);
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
  test('command 조건: 시작한 뒤 가장 최근에 끝난 코드 작업의 검사로 따지고, 끝에 바뀐 시험 파일을 적는다', async () => {
    const project = await newProject('command');
    const run = ok(await start(project.id, { done: [{ kind: 'command', name: 'test' }] }), 201);
    assert.deepEqual(run.done, [{ kind: 'command', name: 'test' }]);

    const first = await job(run.chatId, 'turn');
    await done(first, '코드 작업 없이 답만');
    await done(await job(run.chatId, 'review'), PASS);
    await done(await job(run.chatId, 'accept'), PASS);
    let now = await detail(run.id);
    assert.deepEqual(
      now.checks[0].results.map((r: Json) => [r.ok, r.note]),
      [[false, '실행을 시작한 뒤 끝난 코드 작업이 없어요']],
    );

    const second = await job(run.chatId, 'turn');
    assert.match(second.instruction, /- \[아직\] 명령 test 통과 \(코드 작업의 검사\)/);
    await codeDone(second, [{ name: 'pnpm test', ok: false, how: 'exit 1', tail: '1 failed' }], []);
    // 기계 검사(코드 작업의 검사)가 떨어지면 검토 없이 바로 따진다
    await done(second, '고치는 중');
    now = await detail(run.id);
    assert.equal(now.checks[1].results[0].ok, false);
    assert.match(now.checks[1].results[0].note, /pnpm test.+실패 \(exit 1\)\n1 failed/s);

    const third = await job(run.chatId, 'turn');
    assert.match(third.instruction, /1 failed/, '실패한 끝부분이 다음 회차에 실린다');
    await codeDone(
      third,
      [{ name: 'pnpm test', ok: true, how: 'exit 0', tail: '' }],
      ['src/login.ts', 'src/login.test.ts'],
    );
    await done(third, '고쳤어요');
    await done(await job(run.chatId, 'review'), PASS);
    await done(await job(run.chatId, 'accept'), PASS);
    now = await detail(run.id);
    assert.deepEqual([now.status, now.turns], ['passed', 3]);
    const chat = ok(await api.get(`/api/chats/${run.chatId}`, owner));
    const end = JSON.stringify(chat);
    assert.match(end, /바뀐 시험 파일 1개: src\/login.test.ts/);
  });

  test('결과 카드를 반려하면 끝까지 모드가 멈춘다', async () => {
    const project = await newProject('reject');
    await newItem(project.id);
    await db.sql`
      UPDATE task.agents SET approval_actions = ARRAY['qa.post.publish']
      WHERE lead AND deleted_at IS NULL`;
    const run = ok(await start(project.id, {}), 201);
    const turn = await job(run.chatId, 'turn');
    await tool(turn.run_token, 'request_approval', {
      request_id: randomUUID(),
      action: 'qa.post.publish',
      target_kind: 'post',
      target_id: randomUUID(),
      target_version: 1,
      note: '보내도 될까요',
    });
    await drain();
    await done(await job(run.chatId, 'review'), PASS);
    await done(await job(run.chatId, 'accept'), PASS);
    assert.equal((await detail(run.id)).status, 'waiting_human');
    const card = ok(await api.get(`/api/chats/${run.chatId}`, owner)).card;
    ok(
      await api.request('POST', `/api/approvals/${card.id}/decide`, owner, {
        version: card.version,
        decision: 'reject',
      }),
    );
    await drain();
    const now = await detail(run.id);
    assert.deepEqual([now.status, now.stopReason], ['stopped', 'human']);
  });

  test('Moda는 project_run_propose로 대화에 끝까지 모드를 제안만 하고, 시작은 관리자가 한다', async () => {
    const project = await newProject('propose');
    const goal = '로그인 오류를 끝까지';
    const done = [{ kind: 'command', name: 'test' }];
    const opened = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '로그인 오류 끝까지 고쳐 줘',
        projectId: project.id,
      }),
      201,
    );
    const chatId = opened.chat?.id ?? opened.id;
    const turn = await job(chatId, 'turn');
    const bad = await api.mcp(turn.run_token, 'tools/call', {
      name: 'project_run_propose',
      arguments: { goal, done: [{ kind: 'command', name: 'deploy' }] },
    });
    assert.match(JSON.stringify(bad.json()), /프로젝트 명령에 deploy이 없어요/);
    const offered = await tool(turn.run_token, 'project_run_propose', {
      goal,
      done,
      budget: { turns: 5 },
    });
    assert.equal(offered.next, 'finish_turn');
    const twice = await api.mcp(turn.run_token, 'tools/call', {
      name: 'project_run_propose',
      arguments: { goal, done },
    });
    assert.match(JSON.stringify(twice.json()), /이미 끝까지 모드를 제안했어요/);
    await tool(runner, 'submit_result', {
      task_id: turn.task.id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '끝까지 돌릴까요?' },
    });
    await drain();
    const chat = ok(await api.get(`/api/chats/${chatId}`, owner));
    assert.deepEqual(chat.turns.at(-1).runOffer, {
      summary: goal,
      done,
      budget: { hours: 8, turns: 5 },
    });
    assert.equal(ok(await api.get(`/api/projects/${project.id}/runs`, owner)).items.length, 0);

    // 프로젝트 없는 대화에서는 낼 수 없다
    const loose = ok(
      await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '그냥' }),
      201,
    );
    const looseTurn = await job(loose.chat?.id ?? loose.id, 'turn');
    const none = await api.mcp(looseTurn.run_token, 'tools/call', {
      name: 'project_run_propose',
      arguments: { goal, done },
    });
    assert.match(JSON.stringify(none.json()), /프로젝트가 없는 대화예요/);
  });
});
