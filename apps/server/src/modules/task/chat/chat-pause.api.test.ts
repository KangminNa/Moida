import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';
import { TurnBudgetJob } from './turn-budget.job';

// 잠깐 멈추기 · 이어서 하기 (2026-12-09, 사용자 "작업을 중간에 멈출 수 있게"). 관리자만.
// 멈추면 임대를 쥔 일은 waiting paused, 그 대화의 일은 빌려 주지 않는다. 이으면 대기열로 돌아간다.
// 요청이 거둬지면(멈추기 · 요청 시간 넘음 · turn_stop) 멈춤도 닫혀 이어서 하기는 409

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;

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

const leased = async (chatId: string): Promise<Json | undefined> => {
  const jobs: Json[] = (await tool(runner, 'next_jobs', { limit: 5 })).jobs ?? [];
  return jobs.find((j) => j.task.payload.chat?.chatId === chatId);
};

const detail = async (id: string): Promise<Json> => ok(await api.get(`/api/chats/${id}`, owner));
const press = (id: string, what: 'pause' | 'resume' | 'stop', version: number, as = owner) =>
  api.request('POST', `/api/chats/${id}/${what}`, as, { version });
const taskOf = async (id: string) =>
  (
    await db.sql`SELECT status, wait_reason, lease_until FROM task.tasks WHERE id = ${id}`
  )[0] as Json;

async function openChat(message: string): Promise<{ chat: Json; job: Json }> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message }),
    201,
  );
  const job = await leased(chat.id);
  assert.ok(job, '회차가 빌려지지 않았다');
  return { chat, job };
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '멈춤', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'pause-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'pause-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});

after(async () => {
  await api.close();
});

beforeEach(async () => {
  await drain();
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await db.sql`UPDATE task.chat_pauses SET ended_at = now(), ended_how = 'stopped' WHERE ended_at IS NULL`;
});

describe('잠깐 멈추기', () => {
  test('방문자는 403, 낡은 판은 409, 일하지 않는 대화는 409', async () => {
    const { chat } = await openChat('멈춤 권한');
    const now = await detail(chat.id);
    assert.equal((await press(chat.id, 'pause', now.chat.version, TestUser.visitor)).status, 403);
    assert.equal((await press(chat.id, 'pause', 999)).status, 409);
    assert.equal(
      (await press(chat.id, 'resume', now.chat.version)).status,
      409,
      '멈춘 대화가 아님',
    );
    await db.sql`
      UPDATE task.tasks SET status = 'cancelled', lease_until = NULL
      WHERE status IN ('queued', 'running', 'waiting')`;
    assert.equal((await press(chat.id, 'pause', now.chat.version)).status, 409, '열린 일 없음');
  });

  test('멈추면 도는 일은 기다림 paused, 빌려 주지 않는다. 이으면 다시 빌린다', async () => {
    const { chat, job } = await openChat('길게 일해 줘');
    const now = await detail(chat.id);
    assert.equal(now.pausedAt, null);
    const paused = ok(await press(chat.id, 'pause', now.chat.version));
    assert.equal(paused.id, chat.id);
    const held = await taskOf(job.task.id);
    assert.deepEqual([held.status, held.wait_reason], ['waiting', 'paused']);
    const room = await detail(chat.id);
    assert.equal(typeof room.pausedAt, 'string');
    ok(await press(chat.id, 'pause', room.chat.version)); // 이미 멈췄으면 그대로
    assert.equal(await leased(chat.id), undefined, '멈춘 대화의 일은 빌려 주지 않는다');

    const resumed = await detail(chat.id);
    ok(await press(chat.id, 'resume', resumed.chat.version));
    assert.equal((await taskOf(job.task.id)).status, 'queued');
    assert.equal((await detail(chat.id)).pausedAt, null);
    assert.ok(await leased(chat.id), '이으면 다시 빌린다');
  });

  test('멈춘 채 대화를 멈추면(거두기) 멈춤도 닫혀 이어서 하기는 409', async () => {
    const { chat } = await openChat('멈췄다 끝내기');
    const now = await detail(chat.id);
    ok(await press(chat.id, 'pause', now.chat.version));
    const room = await detail(chat.id);
    ok(await press(chat.id, 'stop', room.chat.version));
    const pauses = await db.sql`
      SELECT ended_how FROM task.chat_pauses WHERE chat_id = ${chat.id}`;
    assert.deepEqual(
      pauses.map((p) => p.ended_how),
      ['stopped'],
    );
    const last = await detail(chat.id);
    assert.equal(last.pausedAt, null);
    assert.equal((await press(chat.id, 'resume', last.chat.version)).status, 409);
  });
});

describe('Moda의 판단 기록 · 요청 끝내기', () => {
  test('decision_note로 남기고 decisions로 본다 (이름의 모양이 틀리면 거절)', async () => {
    const { job } = await openChat('판단 남기기');
    const noted = await tool(job.run_token, 'decision_note', {
      code: 'pick_small_scope',
      reason: '첫 판은 작게',
      rejected: ['한 번에 다'],
    });
    assert.equal(noted.kind, 'note');
    assert.equal(noted.code, 'pick_small_scope');
    const bad = await api.mcp(job.run_token, 'tools/call', {
      name: 'decision_note',
      arguments: { code: 'Bad Name', reason: 'x' },
    });
    assert.equal((bad.json() as Json).result.isError, true, '모양이 틀린 이름');
    const seen = await tool(job.run_token, 'decisions', { code: 'pick_small_scope', here: true });
    assert.equal(seen.decisions.length, 1);
    assert.equal(seen.decisions[0].score, null, '아직 점수 없음');
  });

  test('turn_stop: 대화의 열린 일을 거두고 판단 stop을 남긴다', async () => {
    const { chat, job } = await openChat('끝낼 요청');
    const stopped = await tool(job.run_token, 'turn_stop', {
      reason: '받을 것이 이미 됐어요',
      code: 'done_early',
    });
    assert.equal(stopped.kind, 'stop');
    assert.equal((await taskOf(job.task.id)).status, 'cancelled');
    const room = await detail(chat.id);
    assert.ok(
      room.news.some((n: Json) => /Moda가 요청을 끝냈어요/.test(n.text)),
      '대화에 한 줄',
    );
    assert.equal(room.turns.at(-1).error, 'Moda가 요청을 끝냈어요: 받을 것이 이미 됐어요');
  });

  test('요청 하나의 한도를 넘으면 멈추고 까닭이 답 자리에 보인다. 사람이 멈춘 것에는 까닭이 없다', async () => {
    const { chat, job } = await openChat('글 열 편 써 줘');
    const spend = (method: string) =>
      tool(runner, 'report_progress', {
        task_id: job.task.id,
        events: [{ kind: 'read', body: '', tokens: 1032000 }],
        run_usage: {
          method,
          input_tokens: 1000000,
          output_tokens: 30000,
          cache_read_tokens: 9000000,
          cache_write_tokens: 2000,
        },
      });
    await spend('subscription');
    await api.service(TurnBudgetJob).run(new Date());
    const going = await detail(chat.id);
    assert.equal(going.turns.at(-1).status, 'running', '구독으로 쓴 토큰은 세지 않는다');
    assert.ok(going.usage.budget < 80, `예산 ${going.usage.budget}%`);

    await spend('api_key');
    await api.service(TurnBudgetJob).run(new Date());
    // 이번 달 비용을 세는 다른 테스트에 섞이지 않게
    await db.sql`DELETE FROM task.run_usage WHERE task_id = ${job.task.id}`;
    const over = (await detail(chat.id)).turns.at(-1);
    assert.equal(over.status, 'cancelled');
    assert.match(over.error, /한도를 넘어 멈췄어요 \(토큰 1,032,000\/1,000,000\)/);

    const mine = await openChat('내가 멈출 일');
    const now = await detail(mine.chat.id);
    ok(await press(mine.chat.id, 'stop', now.chat.version));
    const last = (await detail(mine.chat.id)).turns.at(-1);
    assert.deepEqual([last.status, last.error], ['cancelled', null]);
  });

  test('turn_stop의 판단은 이름과 함께 남는다', async () => {
    const { chat, job } = await openChat('끝낼 요청 둘');
    await tool(job.run_token, 'turn_stop', { reason: '다 했어요', code: 'done_early' });
    const rows = await db.sql`
      SELECT kind, code FROM task.decisions WHERE chat_id = ${chat.id} AND kind = 'stop'`;
    assert.deepEqual(
      rows.map((r) => [r.kind, r.code]),
      [['stop', 'done_early']],
    );
  });
});
