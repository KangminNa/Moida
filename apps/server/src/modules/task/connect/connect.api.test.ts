import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { call } from '../../../testing/share-pair';
import { Database, SystemActor } from '../../platform';
import { OAuthGateway } from '../external-tool/oauth.gateway';
import { RegistryCopyService } from '../tool-finder/registry-copy.service';
import { RegistrySync } from '../tool-finder/registry-sync';
import { McpAskGateway } from './mcp-ask.gateway';

// 연결 찾기 · 더하기 (docs/MCP.md 13장): 레지스트리의 사본 받기 → 찾기 → 더하기. 레지스트리는 127.0.0.1의 가짜 서버이고,
// MCP 주소에 직접 묻는 일은 답을 정해 둔다 (바깥에 붙지 않는다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
const META = 'io.modelcontextprotocol.registry/official';
const HOUR = 60 * 60_000;
const u = randomUUID().slice(0, 8);

let api: ApiClient;
let owner: TestUser;
let db: Database;
let fake: Server;
let asks: string[] = [];
/** 레지스트리의 답: 쪽마다 */
let pages: Json[][] = [];
let broken = false;
/** 직접 물었을 때의 답 */
const answers = new Map<string, 'open' | 'login'>();

const entry = (name: string, url: string, more: Json = {}, status = 'active'): Json => ({
  server: { name, remotes: [{ type: 'streamable-http', url, ...more.remote }], ...more.server },
  _meta: { [META]: { status, isLatest: true } },
});

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const find = async (q: string): Promise<Json> =>
  ok(await api.get(`/api/services/find?q=${encodeURIComponent(q)}`, owner));
const add = (from: string, id: string, requestId = randomUUID(), as: TestUser = owner) =>
  api.request('POST', '/api/services', as, { requestId, from, id });
const pull = (at: number) =>
  api.service(RegistryCopyService).pull(new SystemActor(), new Date(Date.now() + at));
const names = async (): Promise<string[]> =>
  (await db.sql`SELECT name FROM task.tool_catalog ORDER BY name COLLATE "C"`).map((r) =>
    String(r.name),
  );

before(async () => {
  process.env.MOIDA_OAUTH_TEST_LOOPBACK = '1';
  fake = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    asks.push(url.search);
    const at = Number(url.searchParams.get('cursor') ?? '0');
    const nextCursor = at + 1 < pages.length ? String(at + 1) : undefined;
    res.writeHead(broken ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ servers: pages[at] ?? [], metadata: { nextCursor } }));
  });
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  process.env.MOIDA_TOOL_REGISTRY_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  db = api.service(Database);
  await db.sql`DELETE FROM task.tool_catalog`;
  await db.sql`DELETE FROM task.tool_catalog_syncs`;
  api.service(McpAskGateway).ask = async (url) => answers.get(url) ?? null;
  api.service(OAuthGateway).firstJson = async () => null;
});

after(async () => {
  await db.sql`DELETE FROM task.tool_catalog`;
  await db.sql`DELETE FROM task.tool_catalog_syncs`;
  await api.close();
  fake.close();
  delete process.env.MOIDA_OAUTH_TEST_LOOPBACK;
  delete process.env.MOIDA_TOOL_REGISTRY_URL;
});

describe('레지스트리의 사본', () => {
  test('처음 뜬 때는 받지 않고, 때가 되면 쪽마다 끝까지 받는다', async () => {
    pages = [
      [entry('com.stripe/mcp', 'https://mcp.stripe.com', { server: { title: 'Stripe' } })],
      [
        entry(`io.github.someone/stripe-${u}`, `https://${u}.example.com/mcp`, {
          server: { title: 'Stripe 모음' },
          remote: { headers: [{ name: 'X-Key', isSecret: true }] },
        }),
        entry(`com.gone${u}/mcp`, `https://mcp.gone${u}.com/mcp`),
        entry('com.stripe/off', 'https://old.stripe.com/mcp', {}, 'deprecated'),
      ],
    ];
    const first = await pull(0);
    assert.ok(first.getTime() > Date.now() + 9 * 60_000);
    assert.equal(asks.length, 0);
    await pull(RegistrySync.FIRST_MS + 60_000);
    assert.equal(asks.length, 2);
    assert.doesNotMatch(asks[0] ?? '', /updated_since/);
    assert.deepEqual(await names(), [
      `com.gone${u}/mcp`,
      'com.stripe/mcp',
      `io.github.someone/stripe-${u}`,
    ]);
  });

  test('다음 날은 바뀐 것만 받아 내린 것을 지운다. 실패하면 앞의 사본을 그대로 쓴다', async () => {
    asks = [];
    broken = true;
    const day = RegistrySync.EVERY_MS + RegistrySync.FIRST_MS + 2 * 60_000;
    const retry = await pull(day);
    assert.ok(retry.getTime() >= Date.now() + day + HOUR - 5_000);
    assert.equal((await names()).length, 3);
    const [row] = await db.sql`SELECT error FROM task.tool_catalog_syncs`;
    assert.match(String(row?.error), /503/);

    broken = false;
    pages = [[entry(`com.gone${u}/mcp`, `https://mcp.gone${u}.com/mcp`, {}, 'deleted')]];
    await pull(day + HOUR + 60_000);
    assert.match(asks.at(-1) ?? '', /updated_since=/);
    assert.deepEqual(await names(), ['com.stripe/mcp', `io.github.someone/stripe-${u}`]);
  });
});

describe('연결 찾기 · 더하기', () => {
  test('관리자만. 공식을 위에, 남이 만든 것은 따로', async () => {
    assert.equal((await api.get('/api/services/find?q=stripe')).status, 403);
    assert.equal((await add('list', 'com.stripe/mcp', randomUUID(), TestUser.visitor)).status, 403);
    assert.equal((await api.get('/api/services/find?q=', owner)).status, 400);
    const got = await find('스트라이프');
    assert.deepEqual(
      [got.title, got.official.id, got.official.official, got.official.host, got.site],
      ['Stripe', 'com.stripe/mcp', true, 'mcp.stripe.com', 'https://dashboard.stripe.com'],
    );
    assert.deepEqual(
      (got.others as Json[]).map((o) => [o.id, o.official, o.login]),
      [[`io.github.someone/stripe-${u}`, false, 'key']],
    );
    assert.ok(got.syncedAt);
    const jira = await find('지라');
    assert.deepEqual(
      [jira.official.from, jira.official.id, jira.site],
      ['preset', 'atlassian', null],
    );
  });

  test('더하기: 머리글은 레지스트리의 것, 같은 요청은 한 번, 같은 주소는 409', async () => {
    const requestId = randomUUID();
    const id = `io.github.someone/stripe-${u}`;
    const made = ok(await add('list', id, requestId), 201);
    assert.deepEqual(
      [made.name, made.title, made.auth, made.headerName],
      [`stripe-${u}`, 'Stripe 모음', 'header', 'X-Key'],
    );
    assert.equal(ok(await add('list', id, requestId), 201).id, made.id);
    assert.equal((await add('list', id)).status, 409);
    const [other] = (await find('stripe')).others as Json[];
    assert.equal(other?.added, true);
    assert.equal((await add('list', `com.none${u}/x`)).status, 404);
    assert.equal((await add('어디', 'x')).status, 400);
  });

  test('관리자의 앱: 같은 답으로 찾고, 붙여 둔 서비스의 상태를 본다', async () => {
    const token = await TestHub.device(api, owner, `연결-${u}`);
    const got = await call(api, token, 'service_find', { q: 'stripe' });
    assert.equal(got.official.id, 'com.stripe/mcp');
    const { services } = await call(api, token, 'services_here', {});
    const made = (services as Json[]).find((s) => s.title === 'Stripe 모음');
    assert.deepEqual([made?.kind, made?.state, made?.tools, made?.held], ['mcp', 'key', 0, 0]);
  });

  test('둘러보기: 아는 서비스와 분류, 더한 것은 표시한다. 팀원의 앱도 이름을 본다', async () => {
    assert.equal((await api.get('/api/services')).status, 403);
    const got = ok(await api.get('/api/services', owner));
    const of = (key: string) => (got.services as Json[]).find((s) => s.key === key);
    assert.equal(of('slack')?.kind, 'talk');
    assert.equal(of('hiworks')?.kind, null, '회사가 만든 MCP가 없다');
    const token = await TestHub.device(api, owner, `둘러보기-${u}`);
    const here = await call(api, token, 'services_known', {});
    assert.deepEqual(here, got);
    assert.equal(of('linear')?.added, false);
    await db.sql`UPDATE task.external_tools SET url = 'https://mcp.linear.app/mcp' WHERE title = 'Stripe 모음'`;
    const added = ok(await api.get('/api/services', owner)).services as Json[];
    assert.deepEqual(
      added.filter((s) => s.added).map((s) => s.key),
      ['linear'],
    );
  });

  test('이름만 같은 회사는 공식이 아니고, Authorization만 적은 곳은 로그인을 물어서 정한다', async () => {
    const host = `mcp.sameco${u}.com`;
    const headers = [{ name: 'Authorization', isSecret: true }];
    pages = [[entry(`com.sameco${u}/mcp`, `https://${host}/mcp`, { remote: { headers } })]];
    await pull(3 * RegistrySync.EVERY_MS);
    const named = (await find(`sameco${u}`)).official;
    assert.deepEqual([named.id, named.official, named.login], [`com.sameco${u}/mcp`, false, null]);
    assert.equal((await find(`sameco${u}.com`)).official.official, true);
    const oauth = api.service(OAuthGateway);
    const before = oauth.firstJson;
    oauth.firstJson = async (urls) =>
      urls.some((x) => x.href.includes('oauth-protected-resource'))
        ? { resource: `https://${host}/mcp`, authorization_servers: [`https://${host}`] }
        : { issuer: `https://${host}` };
    try {
      const made = ok(await add('list', named.id), 201);
      assert.deepEqual([made.auth, made.headerName], ['oauth', null]);
    } finally {
      oauth.firstJson = before;
    }
  });

  test('목록에 없으면 그 도메인의 mcp.에 묻는다. 모르는 도메인은 공식이라고 하지 않는다', async () => {
    const url = `https://mcp.acme${u}.com/mcp`;
    assert.equal((await find(`acme${u}.com`)).official, null);
    answers.set(url, 'open');
    const got = await find(`https://app.acme${u}.com/home`);
    assert.deepEqual(
      [got.official.id, got.official.official, got.official.login, got.site],
      [url, false, 'open', `https://app.acme${u}.com/home`],
    );
    const made = ok(await add('address', url), 201);
    assert.deepEqual([made.name, made.headerName], [`acme${u}`, null]);
    const wrong = await add('address', `https://www.acme${u}.com/`);
    assert.equal(wrong.status, 422);
    assert.match(wrong.text, /MCP 주소가 아니거나/);
    assert.equal((await add('address', 'https://127.0.0.1/mcp')).status, 422);
  });
});
