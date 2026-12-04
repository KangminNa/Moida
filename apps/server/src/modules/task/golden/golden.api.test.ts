import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 골든 과제 (Moda 2 S4a, docs/운영.md 6장 · D10): 내가 맡겨 한 번에 통과한 대화 회차가 쌓이면 서버가 Moda에게 후보 고르기를 맡기고,
// Moda가 task_golden_propose로 올린 후보를 관리자가 고르면, 지금 돌리기 · 매주 한 번 같은 지시로 K번 돌려 검토 에이전트가 채점한다 (pass^k).
// AI는 띄우지 않는다: 러너 대신 시험이 일을 빌리고 끝낸다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
/** 앞 파일이 둔 검토 에이전트의 상태 (뒤 파일이 순서에 기대지 않게 돌려놓는다) */
let reviewerWas: string | null = null;

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '세 줄 요약', score: 5, ok: true, note: '세 줄' }],
});

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function call(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  assert.ok(result, `${name}: ${res.text}`);
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

/** 고른 일 하나를 빌린다 (다른 일은 돌려준다) */
async function take(pick: (j: Json) => boolean, what: string): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const { body } = await call(runner, 'next_jobs', { limit: 10 });
    const jobs = body.jobs as Json[];
    const found = jobs.find(pick);
    for (const j of jobs)
      if (j !== found)
        await call(runner, 'release_job', { task_id: j.task.id, reason: '시험: 다른 일' });
    if (found) return found;
    if (jobs.length === 0) break;
  }
  throw new Error(`${what}이(가) 빌려지지 않았다`);
}

const finish = async (job: Json, text: string) => {
  const done = await call(runner, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  assert.equal(done.ok, true, JSON.stringify(done.body));
  await drain();
};

const list = async (): Promise<Json> => ok(await api.get('/api/golden', owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '골든', siteUrl: api.baseUrl, version });
  const [was] =
    await db.sql`SELECT status FROM task.agents WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  reviewerWas = was ? String(was.status) : null;
  // 앞 시험이 이번 주의 후보 고르기를 이미 만들었을 수 있다: 이 파일의 고르기가 새로 생기게 옛 줄을 뺀다
  await db.sql`UPDATE task.tasks SET request_id = 'old-' || request_id WHERE request_id LIKE 'golden-pick:%'`;
  runner = await api.connectDevice(owner, 'golden-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'golden-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});

after(async () => {
  if (reviewerWas !== null)
    await db.sql`UPDATE task.agents SET status = ${reviewerWas} WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  await api.close();
});

beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'reviewer'`;
});

describe('골든 과제', () => {
  test('방문자 · write 기기는 읽지도 돌리지도 못한다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/golden')).status));
    const writer = {
      authorization: `Bearer ${await api.writeDevice(owner, `golden-writer-${randomUUID().slice(0, 6)}`)}`,
    };
    assert.equal(
      (await api.request('GET', '/api/golden', TestUser.visitor, undefined, writer)).status,
      403,
    );
    assert.equal(
      (await api.request('POST', '/api/golden/run', TestUser.visitor, {}, writer)).status,
      403,
    );
  });

  test('한 번에 통과한 회차가 모이면 Moda가 후보를 고르고, 관리자가 고르면 K번 돌려 검토 에이전트가 채점한다 (pass^k)', async () => {
    // 같은 DB의 앞 시험 파일들도 Moda의 일을 끝내므로 이 시험이 더한 수만 본다
    const finishedNow = async (): Promise<number> => {
      const [lead] = await db.sql`SELECT id FROM task.agents WHERE lead AND deleted_at IS NULL`;
      const usage = ok(await api.get('/api/usage', owner)).agents as Json[];
      return Number(
        (usage.find((a) => a.id === lead?.id)?.scorecard as Json | undefined)?.finished ?? 0,
      );
    };
    const finishedBefore = await finishedNow();
    const turns: string[] = [];
    for (let i = 0; i < 3; i++) {
      const chat = ok(
        await api.request('POST', '/api/chats', owner, {
          requestId: randomUUID(),
          message: `보고서를 세 줄로 요약해 줘 ${i}`,
        }),
        201,
      );
      const turn = await take((j) => j.task.payload.chat?.chatId === chat.id, '회차');
      turns.push(String(turn.task.id));
      await finish(turn, '세 줄 요약: 하나 · 둘 · 셋');
    }
    // 후보가 셋이 되면 서버가 그 주의 후보 고르기를 Moda에게 맡긴다 (주마다 하나)
    const pick = await take((j) => String(j.task.title) === '골든 과제 후보 고르기', '후보 고르기');
    assert.match(String(pick.instruction), /# 골든 과제 후보 고르기/);
    // 앞 시험의 회차도 후보일 수 있어 고르기는 더 일찍 생길 수 있다: 이 시험의 첫 회차는 늘 후보에 있다
    assert.ok(String(pick.instruction).includes(String(turns[0])), '후보마다 task_id');
    assert.ok(
      String(pick.instruction).includes(`task_id ${turns[0]} (유형 짐작 other)`),
      '맡긴 역할이 없는 회차의 유형 짐작은 그 밖',
    );
    const token = String(pick.run_token);
    const wrong = await call(token, 'task_golden_propose', {
      task_id: randomUUID(),
      criteria: ['x'],
    });
    assert.equal(wrong.ok, false, '후보가 아닌 일은 올리지 못한다');
    const proposed = await call(token, 'task_golden_propose', {
      task_id: turns[0],
      criteria: ['세 줄 요약이다'],
      note: '요약은 자주 맡긴다',
    });
    assert.equal(proposed.ok, true, JSON.stringify(proposed.body));
    assert.equal(proposed.body.status, 'proposed');
    assert.equal(proposed.body.kind, 'other', 'kind를 빼면 짐작한 유형');
    const again = await call(token, 'task_golden_propose', {
      task_id: turns[0],
      criteria: ['세 줄 요약이다'],
    });
    assert.equal(again.ok, false, '같은 일은 한 번');
    await finish(pick, '하나 골랐어요');

    let golden = (await list()).goldens[0] as Json;
    assert.deepEqual([golden.status, golden.criteria], ['proposed', ['세 줄 요약이다']]);
    // 관리자가 유형을 바꾼다 (모르는 값은 막는다)
    assert.equal(
      (
        await api.request('POST', `/api/golden/${golden.id}/kind`, owner, {
          version: golden.version,
          kind: 'poem',
        })
      ).status,
      422,
    );
    golden = ok(
      await api.request('POST', `/api/golden/${golden.id}/kind`, owner, {
        version: golden.version,
        kind: 'write',
      }),
    );
    assert.equal(golden.kind, 'write');
    golden = ok(
      await api.request('POST', `/api/golden/${golden.id}/activate`, owner, {
        version: golden.version,
      }),
    );
    assert.equal(golden.status, 'active');

    const batch = ok(await api.request('POST', '/api/golden/run', owner, {}));
    assert.equal(batch.tasks, 2, '고른 과제마다 K(2)번');
    for (let k = 0; k < 2; k++) {
      const run = await take((j) => String(j.task.title).startsWith('골든: '), '돌린 골든 일');
      assert.equal(run.instruction.includes('보고서를 세 줄로 요약해 줘 0'), true, '같은 지시');
      await finish(run, '세 줄 요약: 가 · 나 · 다');
      const review = await take((j) => String(j.task.title).startsWith('골든 채점: '), '채점');
      const [reviewer] = await db.sql`SELECT preset FROM task.agents WHERE id = ${review.agent.id}`;
      assert.equal(reviewer?.preset, 'reviewer', '검토 에이전트가 채점한다');
      assert.match(String(review.instruction), /세 줄 요약이다/);
      await finish(review, PASS);
    }
    const now = await list();
    assert.deepEqual(now.goldens[0].last, {
      batch: batch.batch,
      runs: 2,
      scored: 2,
      passed: 2,
    });
    assert.deepEqual([now.batches[0].batch, now.batches[0].passK], [batch.batch, 100]);
    assert.deepEqual(
      now.kinds,
      [
        {
          kind: 'write',
          active: 1,
          batches: [{ batch: batch.batch, at: now.batches[0].at, passK: 100 }],
        },
      ],
      '유형별 성적',
    );

    const retired = ok(
      await api.request('POST', `/api/golden/${golden.id}/retire`, owner, {
        version: now.goldens[0].version,
      }),
    );
    assert.equal(retired.status, 'retired');
    // 골든 일은 에이전트 성적에 들지 않는다 (실제 일이 아니다)
    assert.equal(
      (await finishedNow()) - finishedBefore,
      4,
      '회차 셋 + 후보 고르기 하나 (골든 두 번은 빠진다)',
    );
  });

  test('고른 과제의 한도는 유형마다다: 다 찬 유형으로는 고르지도 옮기지도 못한다', async () => {
    const [agent] =
      await db.sql`SELECT id, space_id FROM task.agents WHERE lead AND deleted_at IS NULL`;
    const { activePerKind } = await list();
    // 출처 일은 외래키라 아직 과제가 아닌 작업을 하나씩 쓴다
    const sources = (
      await db.sql`
        SELECT id FROM task.tasks t WHERE space_id = ${agent?.space_id}
          AND NOT EXISTS (SELECT 1 FROM task.golden_tasks g WHERE g.source_task_id = t.id)
        LIMIT ${Number(activePerKind) + 3}`
    ).map((r) => String(r.id));
    assert.equal(sources.length, Number(activePerKind) + 3, '출처로 쓸 작업이 모자란다');
    const insert = (kind: string, status: string) => db.sql`
      INSERT INTO task.golden_tasks (space_id, source_task_id, agent_id, title, instruction, criteria, status, kind)
      VALUES (${agent?.space_id}, ${sources.pop() as string}, ${agent?.id}, '한도 시험', '지시', ${['조건']}, ${status}, ${kind})
      RETURNING id, version`;
    for (let i = 0; i < Number(activePerKind); i++) await insert('design', 'active');
    const [extra] = await insert('design', 'proposed');
    const full = await api.request('POST', `/api/golden/${extra?.id}/activate`, owner, {
      version: extra?.version,
    });
    assert.equal(full.status, 422, full.text);
    assert.match(full.text, /유형마다/);
    const [other] = await insert('plan', 'active');
    const moved = await api.request('POST', `/api/golden/${other?.id}/kind`, owner, {
      version: other?.version,
      kind: 'design',
    });
    assert.equal(moved.status, 422, '고른 과제를 다 찬 유형으로 옮기지 못한다');
    // 다른 유형은 그대로 고른다
    const [plan] = await insert('plan', 'proposed');
    const picked = ok(
      await api.request('POST', `/api/golden/${plan?.id}/activate`, owner, {
        version: plan?.version,
      }),
    );
    assert.equal(picked.status, 'active');
    const kinds = (await list()).kinds as Json[];
    assert.equal(kinds.find((k) => k.kind === 'design')?.active, Number(activePerKind));
    assert.equal(kinds.find((k) => k.kind === 'plan')?.active, 2);
    await db.sql`UPDATE task.golden_tasks SET status = 'retired' WHERE title = '한도 시험'`;
  });
});
