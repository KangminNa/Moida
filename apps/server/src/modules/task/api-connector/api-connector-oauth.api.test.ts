import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';
import { ApiConnectorRefreshJob } from './api-connector-refresh.job';

// 인증 한 층 (2026-11-29, docs/MCP.md 8 · 9장): API 커넥터 · MCP 커넥터가 같은 OAuth 로그인을 쓴다.
//   서버가 기본 주소에서 로그인 서버를 찾고(RFC 9728 → 8414), 동적 등록이 없으면 관리자가 넣은 클라이언트로 로그인한다.
//   토큰 주소의 클라이언트 인증(basic · post · none) · 정의서의 범위 · 더 보낼 값 · 갱신 · 부를 때 Bearer · 새 버전의 지우기.
// 바깥 서버는 127.0.0.1의 가짜다 (MOIDA_OAUTH_TEST_LOOPBACK=1: https로 적은 루프백 주소를 http로 연다). AI는 띄우지 않는다.

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const LOOPBACK = 'MOIDA_OAUTH_TEST_LOOPBACK';
const SECRET = 'client-secret-0123456789';

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let writer: Readonly<Record<string, string>>;
let fake: Server;
/** 가짜 서버의 출처 (http: API, https로 적으면 로그인 서버) */
let port = 0;
const http = () => `http://127.0.0.1:${port}`;
const https = () => `https://127.0.0.1:${port}`;

/** 가짜 로그인 서버가 받은 토큰 요청 (폼 · Authorization 머리글) · 승인 코드 · API가 받은 Bearer */
const tokenCalls: { path: string; form: Record<string, string>; auth: string | null }[] = [];
const codes = new Map<string, string>();
const bearers: string[] = [];
let issued = 0;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: { text: result.content?.[0]?.text ?? '' } as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const { ok: done, body } = await tool(token, name, args);
  assert.equal(done, true, JSON.stringify(body));
  return body;
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 새 에이전트에게 일을 맡기고 러너가 빌린다 (작업 토큰) */
async function job(): Promise<string> {
  const a = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `인증 ${randomUUID().slice(0, 6)}`,
      tool: 'claude',
    }),
    201,
  );
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: a.id,
      instruction: '일정 보기',
    }),
    201,
  );
  for (let i = 0; i < 50; i++) {
    const { jobs } = (await call(runner, 'next_jobs')) as { jobs: Json[] };
    const mine = jobs.find((j) => j.task.id === task.id);
    if (mine) return String(mine.run_token);
    if (jobs.length === 0) break;
  }
  throw new Error('맡긴 일을 빌리지 못했어요');
}

async function approve(approvalId: string): Promise<void> {
  const approval = ok(await api.get(`/api/approvals/${approvalId}`, owner));
  ok(
    await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
      version: approval.version,
      decision: 'approve',
    }),
  );
  await drain();
}

const list = async (): Promise<Json> => ok(await api.get('/api/api-connectors', owner));
const one = async (name: string): Promise<Json> =>
  ((await list()).connectors as Json[]).find((c) => c.name === name) as Json;

/** 정의서 하나를 제안하고 승인한다 */
async function plug(name: string, auth: Json): Promise<Json> {
  const token = await job();
  const proposed = await call(token, 'propose_api', {
    request_id: randomUUID(),
    name,
    title: `일정 ${name}`,
    source: { kind: 'docs', url: 'https://docs.example.com/api' },
    spec: {
      base: `${http()}/v1`,
      auth,
      operations: [{ name: 'me', title: '내 정보', effect: 'read', method: 'GET', path: '/me' }],
    },
  });
  await approve(String(proposed.approval_id));
  return one(name);
}

/** 로그인 서버의 승인 화면이 하는 일: 주소를 읽고 승인 코드를 내준다 */
function authorize(url: string): { code: string; state: string; query: Record<string, string> } {
  const query = Object.fromEntries(new URL(url).searchParams);
  const code = `code-${randomUUID()}`;
  codes.set(code, query.code_challenge ?? '');
  return { code, state: query.state ?? '', query };
}

const start = (kind: string, c: Json, as: TestUser = owner, headers: Json = {}) =>
  api.request('POST', `/api/${kind}/${c.id}/oauth/start`, as, { version: c.version }, headers);
const setClient = (kind: string, c: Json, body: Json, as: TestUser = owner, headers: Json = {}) =>
  api.request(
    'POST',
    `/api/${kind}/${c.id}/oauth/client`,
    as,
    { ...body, version: c.version },
    headers,
  );

function json(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

/** 로그인 서버 정보: 동적 등록 없음, 받는 클라이언트 인증은 methods */
function serverMeta(issuer: string, methods: string[]): Json {
  return {
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: methods,
  };
}

/** 가짜 서버: API(/v1) · 보호된 자원 정보 · 로그인 서버 둘(/auth: basic · /auth2: post, 갱신 토큰 없음) · MCP 자원(/mcp2) */
async function fakeServer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (path === '/.well-known/oauth-protected-resource/v1')
    return json(res, 200, { resource: `${http()}/v1`, authorization_servers: [`${https()}/auth`] });
  if (path === '/.well-known/oauth-protected-resource/mcp2')
    return json(res, 200, {
      resource: `${https()}/mcp2`,
      authorization_servers: [`${https()}/auth`],
    });
  if (path === '/.well-known/oauth-authorization-server/auth')
    return json(res, 200, serverMeta(`${https()}/auth`, ['client_secret_basic', 'none']));
  if (path === '/.well-known/oauth-authorization-server/auth2')
    return json(res, 200, serverMeta(`${https()}/auth2`, ['client_secret_post']));
  if (req.method === 'POST' && (path === '/auth/token' || path === '/auth2/token')) {
    const form = Object.fromEntries(new URLSearchParams(text));
    tokenCalls.push({ path, form, auth: req.headers.authorization ?? null });
    if (form.grant_type === 'authorization_code') {
      const challenge = codes.get(form.code ?? '');
      codes.delete(form.code ?? '');
      const sha = createHash('sha256').update(form.code_verifier ?? '');
      if (!challenge || sha.digest('base64url') !== challenge)
        return json(res, 400, { error: 'invalid_grant' });
    } else if (form.grant_type !== 'refresh_token' || !form.refresh_token)
      return json(res, 400, { error: 'invalid_grant' });
    issued += 1;
    return json(res, 200, {
      access_token: `at-${issued}`,
      token_type: 'Bearer',
      expires_in: 3600,
      ...(path === '/auth/token' ? { refresh_token: `rt-${issued}` } : {}),
    });
  }
  if (path === '/v1/me') {
    bearers.push(String(req.headers.authorization ?? ''));
    return json(res, 200, { name: '테스트 계정' });
  }
  json(res, 404, { error: 'not_found' });
}

before(async () => {
  process.env[LOOPBACK] = '1';
  fake = createServer((req, res) => void fakeServer(req, res));
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  port = (fake.address() as AddressInfo).port;
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '인증', siteUrl: api.baseUrl, version });
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'auth-writer')}` };
  const name = `auth-runner-${randomUUID().slice(0, 6)}`;
  runner = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === name) as Json;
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
  await db.sql`UPDATE task.agents SET status = 'paused' WHERE NOT lead`;
  await drain();
  // 같은 DB를 뒤 파일이 쓴다: 이 파일의 커넥터를 지운다 (api_tools 목록이 섞이지 않게)
  await db.sql`DELETE FROM task.api_connectors WHERE name LIKE 'cal%'`;
  await db.sql`DELETE FROM task.external_tools WHERE name = 'mcp-client'`;
  await api.close();
  await new Promise((done) => fake.close(done));
  delete process.env[LOOPBACK];
});

describe('인증 한 층: 미리 등록한 클라이언트 · API 커넥터의 OAuth', () => {
  test('정의서: 예약된 칸 · 목록에 없는 매개변수는 받지 않는다', async () => {
    const token = await job();
    for (const [extra, why] of [
      [{ redirect_uri: 'https://evil.example.com' }, /서버가 정하는 칸/],
      [{ foo: 'bar' }, /받는 칸은/],
    ] as const) {
      const res = await tool(token, 'propose_api', {
        request_id: randomUUID(),
        name: 'bad-auth',
        title: '틀린 정의서',
        source: { kind: 'docs', url: 'https://docs.example.com/api' },
        spec: {
          base: `${http()}/v1`,
          auth: { type: 'oauth', extra_params: extra },
          operations: [{ name: 'me', title: '나', effect: 'read', method: 'GET', path: '/me' }],
        },
      });
      assert.equal(res.ok, false);
      assert.match(res.body.text, why);
    }
  });

  test('방문자 · write 기기는 클라이언트 · 로그인 · 돌아옴을 쓰지 못한다 (403)', async () => {
    const c = await plug('cal-denied', { type: 'oauth' });
    for (const as of [TestUser.visitor]) {
      assert.equal((await setClient('api-connectors', c, { clientId: 'x' }, as)).status, 403);
      assert.equal((await start('api-connectors', c, as)).status, 403);
    }
    const asWriter = TestUser.visitor;
    assert.equal(
      (await setClient('api-connectors', c, { clientId: 'x' }, asWriter, writer)).status,
      403,
    );
    assert.equal((await start('api-connectors', c, asWriter, writer)).status, 403);
    const back = await api.request('GET', '/api/api-connectors/oauth/callback?state=x&code=y');
    assert.equal(back.status, 403);
  });

  test('기본 주소에서 찾기 → 등록이 없으면 클라이언트를 묻는다 → basic으로 토큰 → Bearer로 부름 → 갱신', async () => {
    const c = await plug('cal', {
      type: 'oauth',
      scopes: ['cal.read'],
      extra_params: { access_type: 'offline', prompt: 'consent' },
    });
    assert.equal(c.status, 'active');
    assert.equal(c.oauth.needsLogin, true);
    const listed = await list();
    assert.equal(listed.redirectUri, `${api.baseUrl}/api/api-connectors/oauth/callback`);

    // 로그인 전: 에이전트에게는 ready false, 부르면 로그인이 필요하다는 까닭
    const token = await job();
    const tools = (await call(token, 'api_tools')).connectors as Json[];
    assert.equal(tools.find((t) => t.connector === 'cal')?.ready, false);
    const early = await tool(token, 'api_run', {
      request_id: randomUUID(),
      connector: 'cal',
      operation: 'me',
    });
    assert.match(early.body.text, /로그인이 필요해요/);

    // 동적 등록이 없는 로그인 서버: 클라이언트 없이 시작하면 클라이언트를 넣으라고 한다
    const noClient = await start('api-connectors', c);
    assert.equal(noClient.status, 422, noClient.text);
    assert.match(noClient.text, /자동 등록을 지원하지 않는/);

    ok(await setClient('api-connectors', c, { clientId: 'cid-1', clientSecret: SECRET }), 204);
    const withClient = await one('cal');
    assert.deepEqual(
      [withClient.oauth.clientId, withClient.oauth.clientSecretSet],
      ['cid-1', true],
    );
    assert.ok(!JSON.stringify(await list()).includes(SECRET), '비밀값은 어디에도 나오지 않는다');

    const { url } = ok(await start('api-connectors', withClient));
    const { code, state, query } = authorize(url);
    assert.equal(query.client_id, 'cid-1');
    assert.equal(query.scope, 'cal.read');
    assert.deepEqual([query.access_type, query.prompt], ['offline', 'consent']);
    assert.equal(query.resource, undefined, 'API 커넥터는 resource를 보내지 않는다');
    assert.equal(query.redirect_uri, listed.redirectUri);
    const back = await api.request(
      'GET',
      `/api/api-connectors/oauth/callback?code=${code}&state=${state}`,
      owner,
    );
    assert.equal(back.status, 302, back.text);
    assert.equal(back.location, `/admin/external-tools?api_connected=${c.id}`);

    const first = tokenCalls.at(-1) as (typeof tokenCalls)[number];
    const basic = `Basic ${Buffer.from(`cid-1:${SECRET}`).toString('base64')}`;
    assert.equal(first.auth, basic, 'basic: 머리글로 인증한다');
    assert.equal(first.form.client_id, undefined, 'basic이면 본문에 client_id를 싣지 않는다');
    assert.equal(first.form.client_secret, undefined);
    const after = await one('cal');
    assert.deepEqual([after.oauth.connected, after.oauth.renewable], [true, true]);
    assert.ok(!JSON.stringify(await list()).includes('at-'), '토큰은 화면에 나오지 않는다');

    const me = await call(token, 'api_run', {
      request_id: randomUUID(),
      connector: 'cal',
      operation: 'me',
    });
    assert.equal(me.status, 'done', JSON.stringify(me));
    const used = bearers.at(-1);
    assert.match(String(used), /^Bearer at-\d+$/);

    // 끝나기 전 갱신: 같은 클라이언트 인증으로, 새 토큰으로 부른다
    await api.service(ApiConnectorRefreshJob).run(new Date(Date.now() + 3_000_000));
    const renewed = tokenCalls.at(-1) as (typeof tokenCalls)[number];
    assert.deepEqual([renewed.form.grant_type, renewed.auth], ['refresh_token', basic]);
    await call(token, 'api_run', { request_id: randomUUID(), connector: 'cal', operation: 'me' });
    assert.notEqual(bearers.at(-1), used);
  });

  test('issuer를 적은 정의서 · post 인증 · 갱신 토큰 없음은 화면에 · 로그인 서버가 바뀐 새 버전은 클라이언트까지 지운다', async () => {
    const c = await plug('cal-post', { type: 'oauth', issuer: `${https()}/auth2` });
    ok(await setClient('api-connectors', c, { clientId: 'cid-2', clientSecret: SECRET }), 204);
    const { url } = ok(await start('api-connectors', await one('cal-post')));
    const { code, state } = authorize(url);
    await api.request(
      'GET',
      `/api/api-connectors/oauth/callback?code=${code}&state=${state}`,
      owner,
    );
    const sent = tokenCalls.at(-1) as (typeof tokenCalls)[number];
    assert.equal(sent.path, '/auth2/token');
    assert.deepEqual(
      [sent.auth, sent.form.client_id, sent.form.client_secret],
      [null, 'cid-2', SECRET],
      'post: 본문으로 인증한다',
    );
    const loggedIn = await one('cal-post');
    assert.deepEqual([loggedIn.oauth.connected, loggedIn.oauth.renewable], [true, false]);

    // 다른 로그인 서버의 새 버전: 승인하면 토큰 · 클라이언트를 지운다
    const token = await job();
    const revised = await call(token, 'propose_api', {
      request_id: randomUUID(),
      name: 'cal-post',
      title: '일정 cal-post',
      source: { kind: 'docs', url: 'https://docs.example.com/api' },
      spec: {
        base: `${http()}/v1`,
        auth: { type: 'oauth', issuer: `${https()}/auth` },
        operations: [{ name: 'me', title: '내 정보', effect: 'read', method: 'GET', path: '/me' }],
      },
    });
    await approve(String(revised.approval_id));
    const moved = await one('cal-post');
    assert.deepEqual(
      [moved.oauth.connected, moved.oauth.clientId, moved.oauth.clientSecretSet],
      [false, null, false],
    );
  });

  test('MCP 커넥터도 같은 길: 동적 등록이 없으면 넣은 공개 클라이언트(none)로 로그인한다', async () => {
    const made = ok(
      await api.request('POST', '/api/external-tools', owner, {
        requestId: randomUUID(),
        name: 'mcp-client',
        title: '등록 없는 MCP',
        url: 'https://mcp.example.com/mcp',
        auth: 'oauth',
      }),
      201,
    );
    await db.sql`UPDATE task.external_tools SET url = ${`${https()}/mcp2`} WHERE id = ${made.id}`;
    const read = async () =>
      (ok(await api.get('/api/external-tools', owner)).tools as Json[]).find(
        (t) => t.id === made.id,
      ) as Json;
    assert.equal((await start('external-tools', await read())).status, 422);
    ok(await setClient('external-tools', await read(), { clientId: 'public-1' }), 204);
    const { url } = ok(await start('external-tools', await read()));
    const { code, state, query } = authorize(url);
    assert.deepEqual([query.client_id, query.resource], ['public-1', `${https()}/mcp2`]);
    const back = await api.request(
      'GET',
      `/api/external-tools/oauth/callback?code=${code}&state=${state}`,
      owner,
    );
    assert.equal(back.status, 302, back.text);
    const sent = tokenCalls.at(-1) as (typeof tokenCalls)[number];
    assert.deepEqual([sent.auth, sent.form.client_id], [null, 'public-1'], 'none: client_id만');
    assert.equal((await read()).oauth.connected, true);

    // 주소를 바꾸면 클라이언트도 지운다 (비밀값이 다른 로그인 서버로 가지 않게)
    const tool_ = await read();
    ok(
      await api.request('PATCH', `/api/external-tools/${tool_.id}`, owner, {
        version: tool_.version,
        url: 'https://mcp3.example.com/mcp',
      }),
    );
    assert.equal((await read()).oauth.clientId, null);
  });
});
