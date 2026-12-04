import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 판정 (docs/검색.md 13c): 관리자만. 질문 하나의 마지막 모집단 위 카드에 0 · 1 · 2를 매기고,
// 같은 카드는 관리자의 마지막 판정이 AI 판정보다 앞선다. 공간 밖 카드는 404, 0~2 밖은 400

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const tag = `판정${randomUUID().slice(0, 6)}`;
let key = '';
let cardId = '';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const grade = (body: Json) => api.request('POST', '/api/search/judgments', owner, body);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const made = ok(
    await api.request('POST', '/api/cards', owner, {
      requestId: randomUUID(),
      kind: 'event',
      category: '축제',
      title: `${tag} 강변 축제`,
      line: '강변에서 저녁에 열려요',
      url: 'https://example.org/judge',
      sourceName: '시험',
    }),
    201,
  );
  cardId = String(made.card.id);
  const found = ok(await api.get(`/api/search?q=${encodeURIComponent(`${tag} 축제`)}`, owner));
  key = String(found.key);
});

after(async () => {
  await api.close();
});

describe('검색 판정', () => {
  test('관리자만: 방문자는 막힌다', async () => {
    assert.ok(
      [401, 403].includes((await api.get('/api/search/judgments', TestUser.visitor)).status),
    );
    const res = await api.request('POST', '/api/search/judgments', TestUser.visitor, {
      key,
      cardId,
      grade: 2,
    });
    assert.ok([401, 403].includes(res.status), res.text);
  });

  test('질문 하나: 마지막 모집단의 위 카드, 아직 판정 없음', async () => {
    const one = ok(
      await api.get(`/api/search/judgments/key?key=${encodeURIComponent(key)}`, owner),
    );
    const card = (one.cards as Json[]).find((c) => c.id === cardId);
    assert.ok(card, '검색한 카드가 보인다');
    assert.equal(card.owner, null);
    assert.equal(card.ai, null);
    assert.ok(!('url' in card));
  });

  test('관리자의 판정은 마지막 값이 남는다', async () => {
    assert.equal(ok(await grade({ key, cardId, grade: 1 }), 201).saved, 1);
    ok(await grade({ key, cardId, grade: 2 }), 201);
    const one = ok(
      await api.get(`/api/search/judgments/key?key=${encodeURIComponent(key)}`, owner),
    );
    assert.equal((one.cards as Json[]).find((c) => c.id === cardId)?.owner, 2);
  });

  test('공간에 없는 카드는 404, 0~2 밖 점수는 400', async () => {
    assert.equal((await grade({ key, cardId: randomUUID(), grade: 1 })).status, 404);
    assert.equal((await grade({ key, cardId, grade: 3 })).status, 400);
  });
});
