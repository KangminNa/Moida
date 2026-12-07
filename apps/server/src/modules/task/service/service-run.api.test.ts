import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { Database, OutboxWorker } from '../../platform';
import { PublicHttpsGateway } from '../web/public-https.gateway';

// 바깥 요청 (docs/바깥연결.md, 2026-12-07): 키는 /api/ext/에서만 요청자가 된다.
// 요청은 큐에 쌓여 키마다 concurrency개씩 대화 하나로 돌고, 답이 나면 카드 대신 요청이 끝난다 (웹훅으로 알림).
// 같은 requestId는 한 줄(본문이 다르면 409), 큐가 차면 429, API 키 엔진이 없으면 422, 끊은 키는 401

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let restoreReviewer: (() => Promise<void>) | undefined;
let hook: Server;
let hookUrl: string;
const received: { body: string; signature: string }[] = [];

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

/** 키 원문 → 요청 서명 비밀 (만든 응답에서 받아 둔다) */
const signing = new Map<string, string>();

/** X-Moida-Signature: t=<초>,v1=HMAC(요청 비밀, "t.METHOD.경로.본문") */
function signed(token: string, method: string, path: string, body?: object, at = Date.now()) {
  const t = Math.floor(at / 1000);
  const raw = body ? JSON.stringify(body) : '';
  const v1 = createHmac('sha256', signing.get(token) ?? 'none')
    .update(`${t}.${method}.${path}.${raw}`)
    .digest('hex');
  return { authorization: `Bearer ${token}`, 'x-moida-signature': `t=${t},v1=${v1}` };
}

const ext = (method: string, path: string, token: string | null, body?: object) =>
  api.request(
    method,
    `/api/ext/v1${path}`,
    TestUser.visitor,
    body,
    token ? signed(token, method, `/api/ext/v1${path}`, body) : {},
  );

async function project(): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'plain', name: `바깥 ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/projects', owner, body), 201);
}

const makeKey = (projectId: string, more: Json = {}, as = owner) =>
  api
    .request('POST', `/api/projects/${projectId}/service-keys`, as, {
      requestId: randomUUID(),
      label: '뉴스레터 서버',
      budgetUsd: 10,
      ...more,
    })
    .then((res) => {
      const made = res.status === 201 ? res.json() : null;
      if (made?.token) signing.set(String(made.token), String(made.requestSecret));
      return res;
    });

const ask = (token: string, more: Json = {}) =>
  ext('POST', '/runs', token, { requestId: randomUUID(), instruction: '오늘 글 요약', ...more });

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '요약', score: 5, ok: true, note: '확인함' }],
  fixes: [],
  skip: [],
});

/**
 * 바깥 요청의 대화를 한 번 돌린다: 회차 일에 text로 답하고, 검토 · Moda 판단 일은 통과로 답한다.
 * 다른 대화의 일은 돌려준다. 회차에 답한 뒤 더 빌릴 일이 없으면 끝
 */
async function answer(chatId: string, text: string): Promise<void> {
  let answered = false;
  for (let i = 0; i < 6; i++) {
    const { jobs } = await tool(runner, 'next_jobs', {
      limit: 5,
      tools: ['claude'],
      own_logins: [],
    });
    const mine = (jobs as Json[]).filter((j) => j.task.payload.chat?.chatId === chatId);
    for (const j of jobs as Json[])
      if (!mine.includes(j))
        await tool(runner, 'release_job', { task_id: j.task.id, reason: '시험: 다른 일' });
    if (mine.length === 0) break;
    for (const job of mine) {
      assert.equal(job.task.payload.chat.via, 'service');
      const judging = job.task.payload.chat.review === true;
      if (!judging && answered) {
        await tool(runner, 'release_job', { task_id: job.task.id, reason: '시험: 다음 회차' });
        continue;
      }
      answered ||= !judging;
      await tool(runner, 'submit_result', {
        task_id: job.task.id,
        request_id: randomUUID(),
        status: 'done',
        result: { text: judging ? PASS : text },
      });
    }
    await drain();
    if (mine.every((j) => j.task.payload.chat.review !== true) && answered && i > 0) break;
  }
  assert.ok(answered, '바깥 요청의 일이 빌려지지 않았다');
}

const chatOf = async (runId: string): Promise<string> => {
  const [row] = await db.sql`SELECT chat_id FROM task.service_runs WHERE id = ${runId}`;
  return String(row?.chat_id);
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '바깥', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'svc-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'svc-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  // 웹훅을 시험의 루프백(http)으로 받는다 (기기 연결 뒤에 켠다)
  hook = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({
        body: Buffer.concat(chunks).toString('utf8'),
        signature: String(req.headers['x-moida-signature']),
      });
      res.end('ok');
    });
  });
  await new Promise<void>((done) => hook.listen(0, '127.0.0.1', done));
  const address = hook.address() as { port: number };
  hookUrl = `https://127.0.0.1:${address.port}/hook`;
  process.env[PublicHttpsGateway.TEST_LOOPBACK_ENV] = '1';
  // 대표를 만드는 첫 대화
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '안녕' }),
    201,
  );
  restoreReviewer = await pauseGateReviewer(api, owner);
});
after(async () => {
  await restoreReviewer?.();
  await db.sql`DELETE FROM task.ai_logins WHERE method = 'api_key'`;
  await api.close();
  hook?.close();
  delete process.env[PublicHttpsGateway.TEST_LOOPBACK_ENV];
});

describe('바깥 요청 큐', () => {
  test('키마다 하나씩 차례로 돌고, 답이 나면 끝나 웹훅이 서명과 함께 간다', async () => {
    ok(
      await api.request('PUT', '/api/ai/claude/key', owner, {
        token: `sk-ant-api03-${randomUUID().replaceAll('-', '')}`,
      }),
    );
    const p = await project();
    const made = ok(await makeKey(p.id, { webhookUrl: hookUrl, queueMax: 2 }), 201);
    const requestId = randomUUID();
    const first = ok(await ask(made.token, { requestId, format: 'json', input: { n: 1 } }), 202);
    assert.equal(first.status, 'running');
    const same = ok(await ask(made.token, { requestId, format: 'json', input: { n: 1 } }), 202);
    assert.equal(same.id, first.id);
    const reused = await ask(made.token, { requestId, instruction: '다른 지시' });
    assert.equal(reused.status, 409);
    assert.equal(reused.json().reason, 'request_reused');

    const second = ok(await ask(made.token), 202);
    assert.deepEqual([second.status, second.position], ['queued', 1]);
    ok(await ask(made.token), 202);
    const full = await ask(made.token);
    assert.equal(full.status, 429);
    assert.equal(full.json().reason, 'queue_full');

    // 바깥 요청의 대화는 콘솔 대화 목록에 없다
    const chats = ok(await api.get('/api/chats', owner));
    const chatId = await chatOf(first.id);
    assert.ok(!JSON.stringify(chats).includes(chatId));

    await answer(chatId, '```json\n{"title":"요약"}\n```');
    const doneRun = ok(await ext('GET', `/runs/${first.id}`, made.token));
    assert.equal(doneRun.status, 'done', JSON.stringify(doneRun));
    assert.deepEqual(doneRun.result.json, { title: '요약' });
    const next = ok(await ext('GET', `/runs/${second.id}`, made.token));
    assert.equal(next.status, 'running');

    // 웹훅: 본문은 GET과 같은 모양, 서명은 t.본문의 HMAC
    const sent = received.find((r) => JSON.parse(r.body).run.id === first.id);
    assert.ok(sent, '웹훅이 오지 않았다');
    const [t, v1] = sent.signature.split(',').map((x) => x.split('=')[1]);
    const expect = createHmac('sha256', made.webhookSecret)
      .update(`${t}.${sent.body}`)
      .digest('hex');
    assert.equal(v1, expect);
    const [row] = await db.sql`SELECT notified_at FROM task.service_runs WHERE id = ${first.id}`;
    assert.ok(row?.notified_at);

    // 다른 키는 남의 요청을 보지 못하고, 거두면 다음이 돈다
    const other = ok(await makeKey(p.id), 201);
    assert.equal((await ext('GET', `/runs/${first.id}`, other.token)).status, 404);
    const cancelled = ok(await ext('POST', `/runs/${second.id}/cancel`, made.token));
    assert.equal(cancelled.status, 'cancelled');
    const runs = ok(await api.get(`/api/service-keys/${made.key.id}/runs`, owner));
    assert.deepEqual(
      runs.items.map((r: Json) => r.status),
      ['running', 'cancelled', 'done'],
    );
  });
  test('조건 · 답 모양: 모르는 열쇠는 422, 모양이 틀린 답은 Moda가 한 번 더 고친다', async () => {
    const p = await project();
    const made = ok(await makeKey(p.id), 201);
    const bad = await ask(made.token, {
      output: { format: 'json', schema: { type: 'object', pattern: 'a+' } },
    });
    assert.equal(bad.status, 422, bad.text);
    assert.equal(bad.json().reason, 'output_schema');
    const textSchema = await ask(made.token, {
      output: { format: 'text', schema: { type: 'object' } },
    });
    assert.equal(textSchema.status, 422, textSchema.text);

    const schema = {
      type: 'object',
      required: ['title', 'tags'],
      additionalProperties: false,
      properties: {
        title: { type: 'string', maxLength: 20 },
        tags: { type: 'array', items: { type: 'string' } },
      },
    };
    const run = ok(
      await ask(made.token, {
        doneWhen: ['제목은 20자 이하'],
        mustNot: ['광고 문구'],
        output: { format: 'json', schema },
      }),
      202,
    );
    const chatId = await chatOf(run.id);
    await answer(chatId, '{"title":"요약"}');
    const retry = ok(await ext('GET', `/runs/${run.id}`, made.token));
    assert.equal(retry.status, 'running', '모양이 틀리면 고치는 회차가 열린다');
    await answer(chatId, '{"title":"요약","tags":["뉴스"]}');
    const done = ok(await ext('GET', `/runs/${run.id}`, made.token));
    assert.equal(done.status, 'done', JSON.stringify(done));
    assert.deepEqual(done.result.json, { title: '요약', tags: ['뉴스'] });
  });
});
