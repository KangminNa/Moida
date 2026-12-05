import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 골든 질문 (docs/검색.md 13c): 관리자만. 관리자가 쓴 것은 바로 고른 것(active), 카드는 공간의 카드만(404),
// 꼭 나올 카드는 1~10장, 같은 requestId는 처음 것, 상태는 version으로 (낡으면 409)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const tag = `골든${randomUUID().slice(0, 6)}`;
const cards: string[] = [];

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const add = (body: Json) =>
  api.request('POST', '/api/search/goldens', owner, { requestId: randomUUID(), ...body });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  for (const name of ['꼭 나올 축제', '나오면 안 될 축제']) {
    const made = ok(
      await api.request('POST', '/api/cards', owner, {
        requestId: randomUUID(),
        kind: 'event',
        category: '축제',
        title: `${tag} ${name}`,
        line: `${name} 한 줄`,
        url: `https://example.org/${encodeURIComponent(name)}`,
        sourceName: '시험',
      }),
      201,
    );
    cards.push(String(made.card.id));
  }
});

after(async () => {
  await api.close();
});

describe('골든 질문', () => {
  test('관리자만: 방문자는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/search/goldens', TestUser.visitor)).status));
  });

  test('관리자가 쓰면 바로 고른 것, 같은 requestId는 처음 것', async () => {
    const requestId = randomUUID();
    const body = { requestId, q: `${tag} 축제`, must: [cards[0]], mustNot: [cards[1]] };
    const made = ok(await api.request('POST', '/api/search/goldens', owner, body), 201);
    assert.equal(made.status, 'active');
    assert.equal(made.createdBy, 'owner');
    assert.deepEqual(made.must, [cards[0]]);
    assert.deepEqual(made.mustNot, [cards[1]]);
    const again = ok(await api.request('POST', '/api/search/goldens', owner, body), 201);
    assert.equal(again.id, made.id);
    const list = ok(await api.get('/api/search/goldens', owner));
    assert.ok((list.items as Json[]).some((g) => g.id === made.id));
    assert.equal(list.activeMax, 50);
  });

  test('없는 카드는 404, 꼭 나올 카드가 없으면 422(규칙), 카드 id 모양이 틀리면 400', async () => {
    assert.equal((await add({ q: `${tag} 없음`, must: [randomUUID()] })).status, 404);
    assert.equal((await add({ q: `${tag} 빈`, must: [] })).status, 422);
    assert.equal((await add({ q: `${tag} 모양`, must: ['card-1'] })).status, 400);
  });

  test('내리고 다시 고른다: 낡은 version은 409', async () => {
    const made = ok(await add({ q: `${tag} 내리기`, must: [cards[0]] }), 201);
    const retired = ok(
      await api.request('PATCH', `/api/search/goldens/${made.id}`, owner, {
        status: 'retired',
        version: made.version,
      }),
    );
    assert.equal(retired.status, 'retired');
    const stale = await api.request('PATCH', `/api/search/goldens/${made.id}`, owner, {
      status: 'active',
      version: made.version,
    });
    assert.equal(stale.status, 409, stale.text);
    const back = ok(
      await api.request('PATCH', `/api/search/goldens/${made.id}`, owner, {
        status: 'active',
        version: retired.version,
      }),
    );
    assert.equal(back.status, 'active');
  });
});
