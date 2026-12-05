import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';
import { Database } from '../../platform';

// 검색 흐름 (docs/검색.md 4장 ①~⑤, 13.3): 서버가 AI 없이 질문 읽기 → grep → 관련 → 점수 → 모집단.
// 검색은 메일로 가입한 사람만(S3, 방문자는 401 login_required, 기록이 남는다), 관리자의 시험대는 기록하지 않는다.
// 카드에는 공개 여부가 없다. 바뀐 카드 · 만료된 카드 · 지난 행사는 빠진다. 출처 링크는 /api/search/go로 (S4, 누름을 센다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let reader: TestUser;
let publicReader: string;
let allReader: string;
/** 이 시험만의 낱말 (다른 시험의 카드와 섞이지 않게) */
const tag = `모이다${randomUUID().slice(0, 6)}`;
const ids: Record<string, string> = {};

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function add(name: string, over: Json): Promise<Json> {
  const made = ok(
    await api.request('POST', '/api/cards', owner, {
      requestId: randomUUID(),
      kind: 'event',
      category: '축제',
      title: `${tag} ${name}`,
      line: `${name} 한 줄`,
      url: `https://example.org/${encodeURIComponent(name)}`,
      sourceName: '시험',
      ...over,
    }),
    201,
  ).card;
  ids[name] = made.id;
  return made;
}

const search = (q: string, as: TestUser = reader) => api.request('POST', '/api/search', as, { q });

async function tool(token: string, args: Json): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name: 'search_cards', arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent as Json;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  const site = await SearchSite.open(api, owner);
  reader = await site.reader(`search${tag}`);
  publicReader = await api.connectDevice(owner, 'search-public', 'read_public');
  allReader = await api.connectDevice(owner, 'search-all', 'read_all');
  const rule = (kind: string, term: string, value: Json) =>
    api.request('POST', '/api/search/rules', owner, { requestId: randomUUID(), kind, term, value });
  ok(await rule('region', `${tag}구`, { code: '11710' }), 201);
  ok(await rule('relate', '축제', { categories: ['교통'] }), 201);
  await add('송파 축제', { region: '1171010100', facts: { place: '올림픽공원' } });
  await add('마포 축제', { region: '11440' });
  await add('지난 축제', { startsOn: '2020-01-01', endsOn: '2020-01-02' });
  await add('만료 축제', { expiresAt: '2020-01-01T00:00:00Z' });
  const old = await add('옛 축제', { region: '11710' });
  await add('새 축제', { region: '11710', line: '바뀐 내용', replaces: old.id });
  await add('셔틀 버스', {
    kind: 'notice',
    category: '교통',
    region: '11710',
    title: '셔틀 버스 안내',
  });
});

after(async () => {
  await api.close();
});

describe('검색', () => {
  test('방문자는 401 login_required', async () => {
    const res = await search(`${tag} 축제`, TestUser.visitor);
    assert.equal(res.status, 401, res.text);
    assert.equal(res.json().reason, 'login_required');
  });

  test('가입한 사람: 살아 있는 카드만, 질문 읽기 · 근거 · 관련 · 해시', async () => {
    const found = ok(await search(`${tag}구에서 하는 축제 추천해줘`));
    assert.equal(found.reading.region, '11710');
    assert.ok(found.reading.categories.length === 0);
    assert.ok(found.reading.words.includes('축제'));
    assert.ok(!found.reading.words.includes('추천'), '기본 사전의 버릴 말');
    const names = (found.cards as Json[]).map((c) => c.id);
    assert.ok(names.includes(ids['송파 축제']));
    assert.ok(names.includes(ids['새 축제']));
    for (const gone of ['지난 축제', '만료 축제', '옛 축제', '마포 축제'])
      assert.ok(!names.includes(ids[gone]), `${gone}은 빠진다`);
    const top = (found.cards as Json[]).find((c) => c.id === ids['송파 축제']) as Json;
    assert.ok(top.why.includes('title') && top.why.includes('region'), JSON.stringify(top));
    assert.ok(
      (found.related as Json[]).some((c) => c.id === ids['셔틀 버스']),
      '관련 붙이기',
    );
    assert.match(found.population.hash, /^[0-9a-f]{64}$/);
    const again = ok(await search(`${tag}구에서 하는 축제 추천해줘`));
    assert.equal(again.population.hash, found.population.hash, '같은 질문 · 같은 판이면 같은 해시');
  });

  test('검색은 기록 · 모집단을 남기고 누가 물었는지(주소 · IP)는 남기지 않는다', async () => {
    const q = `${tag} 기록 축제`;
    const found = ok(await search(q));
    const rows = await db.sql<Json[]>`SELECT * FROM search.queries WHERE q = ${q}`;
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.asked_by, 'reader');
    assert.equal(rows[0]?.population_hash, found.population.hash);
    const pops = await db.sql<Json[]>`
      SELECT card_ids FROM search.populations WHERE hash = ${found.population.hash}`;
    assert.equal(pops.length, 1);
  });

  test('출처 링크 /api/search/go: 그 검색의 모집단 카드만 302, 처음 누름만 센다 (S4)', async () => {
    const found = ok(await search(`${tag} 송파 축제`));
    assert.match(String(found.queryId), /^[0-9a-f-]{36}$/);
    const card = (found.cards as Json[]).find((c) => c.id === ids['송파 축제']) as Json;
    const go = `/api/search/go/${found.queryId}/${card.id}`;
    const first = await api.get(go, TestUser.visitor);
    assert.equal(first.status, 302, first.text);
    assert.equal(first.location, card.url);
    assert.equal((await api.get(go, reader)).status, 302);
    const clicks = await db.sql`SELECT 1 FROM search.clicks WHERE query_id = ${found.queryId}`;
    assert.equal(clicks.length, 1, '같은 검색 · 같은 카드는 한 번');
    const outside = await api.get(`/api/search/go/${found.queryId}/${ids['만료 축제']}`, reader);
    assert.equal(outside.status, 404, outside.text);
    assert.equal((await api.get(`/api/search/go/nope/${card.id}`, reader)).status, 400);
  });

  test('시험대 (관리자): 쓴 규칙 · 가중치 판, 기록하지 않음', async () => {
    for (const who of [TestUser.visitor, reader])
      assert.ok([401, 403].includes((await api.get('/api/search/plan?q=x', who)).status));
    const q = `${tag}구 축제 시험대`;
    const plan = ok(await api.get(`/api/search/plan?q=${encodeURIComponent(q)}`, owner));
    assert.ok((plan.cards as Json[]).some((c) => c.id === ids['송파 축제']));
    assert.ok(plan.ruleIds.length >= 1);
    assert.equal(typeof plan.weightsSeq, 'number');
    assert.deepEqual(plan.relatedCategories, ['교통']);
    const rows = await db.sql`SELECT 1 FROM search.queries WHERE q = ${q}`;
    assert.equal(rows.length, 0);
  });

  test('MCP search_cards: 읽기 권한이면 같은 카드, 글은 싣지 않는다', async () => {
    const pub = await tool(publicReader, { q: `${tag} 송파 축제` });
    const all = await tool(allReader, { q: `${tag} 송파 축제`, limit: 5 });
    assert.ok((pub.cards as Json[]).some((c) => c.id === ids['송파 축제']));
    assert.deepEqual(
      (pub.cards as Json[]).map((c) => c.id).slice(0, 5),
      (all.cards as Json[]).map((c) => c.id),
    );
    assert.ok(all.cards.length <= 5);
    assert.equal(all.article, null);
  });

  test('질문 모양: 비었거나 200자 넘음 · limit 범위 밖은 400, 버릴 말뿐이면 빈 결과', async () => {
    assert.equal((await search('   ')).status, 400);
    assert.equal((await search('가'.repeat(201))).status, 400);
    assert.equal(
      (await api.request('POST', '/api/search', reader, { q: 'a', limit: 99 })).status,
      400,
    );
    const empty = ok(await search('추천 좀 알려줘'));
    assert.equal(empty.cards.length, 0);
  });

  test('가입한 사람마다 시도 제한 · 횟수 (429)', async () => {
    let last = 0;
    for (let i = 0; i < 40 && last !== 429; i++) last = (await search(`${tag} ${i}`)).status;
    assert.equal(last, 429);
  });
});
