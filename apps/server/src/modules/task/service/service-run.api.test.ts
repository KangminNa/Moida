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

const ext = (method: string, path: string, token: string | null, body?: object) =>
  api.request(
    method,
    `/api/ext/v1${path}`,
    TestUser.visitor,
    body,
    token ? { authorization: `Bearer ${token}` } : {},
  );

async function project(): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'plain', name: `바깥 ${randomUUID().slice(0, 6)}` };
  return ok(await api.request('POST', '/api/projects', owner, body), 201);
}

const makeKey = (projectId: string, more: Json = {}, as = owner) =>
  api.request('POST', `/api/projects/${projectId}/service-keys`, as, {
    requestId: randomUUID(),
    label: '뉴스레터 서버',
    budgetUsd: 10,
    ...more,
  });

const ask = (token: string, more: Json = {}) =>
  ext('POST', '/runs', token, { requestId: randomUUID(), instruction: '오늘 글 요약', ...more });

/** 바깥 요청의 대화에서 회차 일 하나를 빌려 답한다 */
async function answer(chatId: string, text: string): Promise<void> {
  const { jobs } = await tool(runner, 'next_jobs', { limit: 5, tools: ['claude'], own_logins: [] });
  const job = (jobs as Json[]).find((j) => j.task.payload.chat?.chatId === chatId);
  assert.ok(job, '바깥 요청의 일이 빌려지지 않았다');
  assert.equal(job.task.payload.chat.via, 'service');
  await tool(runner, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  await drain();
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
  restoreReviewer = await pauseGateReviewer(db);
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
});
