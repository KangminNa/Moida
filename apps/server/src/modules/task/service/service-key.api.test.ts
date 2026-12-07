import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 바깥 연결 키 (docs/바깥연결.md, 2026-12-07): 관리자만 만들고 · 보고 · 끊는다(방문자 403).
// 원문 · 웹훅 비밀은 만든 응답에 한 번, 키는 /api/ext/에서만 요청자이고 끊으면 401. 큐는 service-run.api.test.ts

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const hookUrl = 'https://hooks.example.com/moida';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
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

const ask = (
  token: string,
  body: object = { requestId: randomUUID(), instruction: '오늘 글 요약' },
) =>
  api.request(
    'POST',
    '/api/ext/v1/runs',
    TestUser.visitor,
    body,
    signed(token, 'POST', '/api/ext/v1/runs', body),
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

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '바깥', siteUrl: api.baseUrl, version });
});
after(async () => {
  await api.close();
});

describe('바깥 연결 키', () => {
  test('관리자만 만든다. 원문은 한 번, 해시는 싣지 않는다. 끊으면 401', async () => {
    const p = await project();
    assert.notEqual((await makeKey(p.id, {}, TestUser.visitor)).status, 201);
    assert.equal((await api.get(`/api/projects/${p.id}/service-keys`)).status, 403);
    const requestId = randomUUID();
    const made = ok(await makeKey(p.id, { requestId, webhookUrl: hookUrl }), 201);
    assert.match(made.token, /^moida_svc_[A-Za-z0-9_-]{40,}$/);
    assert.match(made.webhookSecret, /^whsec_/);
    assert.match(made.requestSecret, /^msk_/);
    assert.equal(made.endpoint, `${api.baseUrl}/api/ext/v1/runs`);
    assert.ok(!JSON.stringify(made.key).includes('hash'));
    const again = ok(await makeKey(p.id, { requestId }), 201);
    assert.deepEqual(
      [again.key.id, again.token, again.requestSecret, again.webhookSecret],
      [made.key.id, null, null, null],
    );
    assert.equal((await api.get(`/api/service-keys/${made.key.id}/secrets`)).status, 403);
    const shown = ok(await api.get(`/api/service-keys/${made.key.id}/secrets`, owner));
    assert.deepEqual(shown, {
      requestSecret: made.requestSecret,
      webhookSecret: made.webhookSecret,
    });
    assert.equal((await makeKey(p.id, { webhookUrl: 'http://example.com/x' })).status, 422);

    // 키는 /api/ext/에서만 요청자다: 콘솔 API에는 방문자
    const consoleApi = await api.request('GET', '/api/projects', TestUser.visitor, undefined, {
      authorization: `Bearer ${made.token}`,
    });
    assert.ok([401, 403].includes(consoleApi.status), consoleApi.text);
    assert.equal((await ask('moida_svc_nope')).status, 401);
    // 서명: 없거나 · 본문이 다르거나 · 5분 넘게 지난 서명은 401 bad_signature
    const body = { requestId: randomUUID(), instruction: '오늘 글 요약' };
    const path = '/api/ext/v1/runs';
    const send = (headers: Record<string, string>, sent: object = body) =>
      api.request('POST', path, TestUser.visitor, sent, headers);
    const unsigned = await send({ authorization: `Bearer ${made.token}` });
    assert.equal(unsigned.status, 401);
    assert.equal(unsigned.json().reason, 'bad_signature');
    const tampered = await send(signed(made.token, 'POST', path, body), {
      ...body,
      instruction: '다른 일',
    });
    assert.equal(tampered.json().reason, 'bad_signature');
    const stale = await send(signed(made.token, 'POST', path, body, Date.now() - 10 * 60_000));
    assert.equal(stale.json().reason, 'bad_signature');
    const noEngine = await ask(made.token);
    assert.equal(noEngine.status, 422, 'API 키 엔진이 없으면 받지 않는다');
    assert.equal(noEngine.json().reason, 'no_api_key_engine');

    ok(await api.request('POST', `/api/service-keys/${made.key.id}/revoke`, owner));
    assert.equal((await ask(made.token)).status, 401);
    const list = ok(await api.get(`/api/projects/${p.id}/service-keys`, owner));
    assert.equal(list.items.length, 0);
  });
});

describe('바깥 연결 키 고치기', () => {
  test('이름 · 예산 · 동시 수를 version으로 고치고, 규칙에 어긋나면 422', async () => {
    const p = await project();
    const made = ok(await makeKey(p.id), 201);
    const edited = ok(
      await api.request('PATCH', `/api/service-keys/${made.key.id}`, owner, {
        version: made.key.version,
        label: '새 이름',
        budgetUsd: 3,
        concurrency: 2,
      }),
    );
    assert.deepEqual(
      [edited.label, edited.budgetMicros, edited.concurrency],
      ['새 이름', 3_000_000, 2],
    );
    const stale = await api.request('PATCH', `/api/service-keys/${made.key.id}`, owner, {
      version: made.key.version,
      label: '낡은 판',
    });
    assert.equal(stale.status, 409);
    const bad = await api.request('PATCH', `/api/service-keys/${made.key.id}`, owner, {
      version: edited.version,
      concurrency: 9,
    });
    assert.equal(bad.status, 400);
    const runs = ok(await api.get(`/api/service-keys/${made.key.id}/runs`, owner));
    assert.deepEqual(runs.items, []);
  });
});
