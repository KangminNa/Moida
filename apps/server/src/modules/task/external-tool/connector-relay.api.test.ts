import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database } from '../../platform';

// 원격 MCP 이어 주기: 앱에서 도는 일은 MCP의 토큰을 받지 않고 서버의 /mcp/x/<이름>으로 부른다. 서버 러너의 일은 그대로.
// 원격 MCP 대신 127.0.0.1의 서버를 쓴다 (PublicHttpsGateway의 시험 스위치, 주소는 SQL로 넣는다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;
const LOOPBACK = 'MOIDA_OAUTH_TEST_LOOPBACK';
const NAME = 'relay-docs';
const SECRET = `relay-secret-${randomUUID()}`;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let hub: TestHub;
let hubToken: string;
let server: string;
let remote: Server;
let toolId: string;
const got: { headers: IncomingMessage['headers']; method: string; body: Json | null }[] = [];
let status = 200;

function ok(res: ApiResult, code = 200): Json {
  assert.equal(res.status, code, res.text);
  return res.status === 204 ? {} : res.json();
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as Json;
  assert.equal(result.isError ?? false, false, res.text);
  return result.structuredContent as Json;
}

const next = (token: string) =>
  tool(token, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });

async function leased(token: string, chatId: string): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const jobs = (await next(token)).jobs as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('맡긴 일을 빌리지 못했어요');
}

const ask = (token: string, message: string) =>
  tool(token, 'ask_agent', { request_id: randomUUID(), message }).then((r) => String(r.id));

const relay = (token: string | null, body: Json, name = NAME, method = 'POST') =>
  api.request(method, `/mcp/x/${name}`, TestUser.visitor, body, {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    accept: 'application/json, text/event-stream',
    'mcp-session-id': 's-1',
    'x-odd': 'no',
  });
const calls = (name: string): Json => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name, arguments: { q: '한글' } },
});

before(async () => {
  process.env[LOOPBACK] = '1';
  remote = createServer((req, res) => {
    let text = '';
    req.on('data', (c) => {
      text += c;
    });
    req.on('end', () => {
      got.push({
        headers: req.headers,
        method: req.method ?? '',
        body: text ? JSON.parse(text) : null,
      });
      if (status !== 200) {
        res.writeHead(status, { location: 'https://evil.example.com/' });
        res.end(SECRET);
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'mcp-session-id': 's-2',
        'x-inner': '1',
      });
      res.write('event: message\ndata: {"jsonrpc":"2.0",');
      res.end('"id":1,"result":{}}\n\n');
    });
  });
  await new Promise<void>((resolve) => remote.listen(0, '127.0.0.1', resolve));
  const { port } = remote.address() as AddressInfo;

  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  db = api.service(Database);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  server = (await api.runnerDevice(owner, 'relay-server')).token;
  hubToken = await TestHub.device(api, owner, 'relay 노트북');
  hub = await TestHub.ready(api, hubToken, { name: 'relay 노트북' });
  await next(hubToken);
  const made = ok(
    await api.request('POST', '/api/external-tools', owner, {
      requestId: randomUUID(),
      name: NAME,
      title: '이어 줄 문서',
      url: 'https://mcp.example.com/mcp',
      headerName: 'Authorization',
      secret: SECRET,
    }),
    201,
  );
  toolId = made.id;
  const catalog = [
    { name: 'search', description: '문서 찾기' },
    { name: 'wipe', description: '모두 지우기', destructive: true },
  ];
  await db.sql`UPDATE task.external_tools SET url = ${`https://127.0.0.1:${port}/mcp`},
    catalog = ${db.sql.json(catalog)} WHERE id = ${toolId}`;
});

after(async () => {
  delete process.env[LOOPBACK];
  await db.sql`DELETE FROM task.external_tools WHERE id = ${toolId}`;
  hub.close();
  remote.close();
  await api.close();
});

test('앱에서 도는 일은 토큰 대신 서버의 주소와 작업 토큰을 받고, 서버 러너의 일은 그대로다', async () => {
  const job = await leased(hubToken, await ask(hubToken, '문서에서 찾아줘'));
  assert.ok(!JSON.stringify(job).includes(SECRET), '토큰은 사람 컴퓨터로 가지 않는다');
  const mine = (job.tools as Json[]).find((t) => t.name === NAME);
  assert.match(mine?.url, /^https?:\/\/[^/]+\/mcp\/x\/relay-docs$/);
  assert.deepEqual(mine?.headers, { Authorization: `Bearer ${job.run_token}` });
  assert.equal(mine?.relay, true);
  assert.deepEqual(mine?.blocked, ['wipe']);

  const chatId = await ask(hubToken, '서버에서 찾아줘');
  const { chat } = ok(await api.get(`/api/chats/${chatId}`, owner));
  ok(
    await api.request('PATCH', `/api/chats/${chatId}`, owner, {
      version: chat.version,
      target: 'server',
    }),
  );
  const there = await leased(server, chatId);
  const direct = (there.tools as Json[]).find((t) => t.name === NAME);
  assert.deepEqual(direct?.headers, { Authorization: `Bearer ${SECRET}` });
  assert.equal(direct?.relay, undefined);
});

test('이어 주기: 토큰은 서버가 붙이고 답은 그대로 흘려 보낸다. 지우는 도구 · 꺼진 MCP · 끝난 일은 막는다', async () => {
  const chatId = await ask(hubToken, '한 번 더 찾아줘');
  const token = String((await leased(hubToken, chatId)).run_token);
  got.length = 0;
  const res = await relay(token, calls('search'));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.text, 'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{}}\n\n');
  assert.equal(res.header('mcp-session-id'), 's-2');
  assert.equal(res.header('x-inner'), null);
  assert.equal(got[0]?.headers.authorization, `Bearer ${SECRET}`);
  assert.equal(got[0]?.headers['mcp-session-id'], 's-1');
  assert.equal(got[0]?.headers['x-odd'], undefined);
  assert.deepEqual(got[0]?.body, calls('search'));

  got.length = 0;
  assert.equal((await relay(token, calls('wipe'))).status, 403);
  assert.equal(
    (await relay(token, [calls('search'), calls('wipe')] as Json)).status,
    403,
    '묶음도',
  );
  assert.equal((await relay(token, calls('later'))).status, 403, '확인한 목록에 없는 도구');
  assert.equal((await relay(token, calls('search'), 'relay-none')).status, 404);
  assert.equal((await relay(null, calls('search'))).status, 401);
  assert.equal(
    (await relay(hubToken, calls('search'))).status,
    401,
    '기기 토큰으로는 부르지 못한다',
  );
  assert.equal(got.length, 0, '막은 것은 바깥에 닿지 않는다');

  for (const code of [302, 401]) {
    status = code;
    const refused = await relay(token, calls('search'));
    assert.equal(refused.status, 502, refused.text);
    assert.ok(!refused.text.includes(SECRET));
  }
  status = 200;
  assert.equal((await relay(token, {}, NAME, 'DELETE')).status, 200, '세션 끝내기');
  assert.equal(got.at(-1)?.method, 'DELETE');

  await db.sql`UPDATE task.external_tools SET status = 'off' WHERE id = ${toolId}`;
  assert.equal((await relay(token, calls('search'))).status, 404, '끄면 바로 듣는다');
  await db.sql`UPDATE task.external_tools SET status = 'active' WHERE id = ${toolId}`;
  const { chat } = ok(await api.get(`/api/chats/${chatId}`, owner));
  ok(await api.request('POST', `/api/chats/${chatId}/stop`, owner, { version: chat.version }));
  assert.equal((await relay(token, calls('search'))).status, 401, '멈춘 일의 토큰은 듣지 않는다');
});

test('새것 · 상대의 말이 깨운 차례의 토큰으로는 이어 주지 않는다', async () => {
  const chat = await ask(hubToken, '새것을 읽어줘');
  await db.sql`UPDATE task.tasks SET payload = jsonb_set(payload, '{chat,pull}', '"arrive"')
    WHERE payload->'chat'->>'chatId' = ${chat}`;
  const job = await leased(hubToken, chat);
  assert.deepEqual(job.tools, []);
  const before = got.length;
  assert.equal((await relay(job.run_token, calls('search'))).status, 403);
  assert.equal(got.length, before);
});
