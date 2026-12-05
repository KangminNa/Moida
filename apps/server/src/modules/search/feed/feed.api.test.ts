import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// API 수집 (docs/검색.md 13f): 관리자만 더하고 · 바꾸고 · 돌려 본다. 서비스 키는 응답에 나가지 않는다 (hasKey만).
// 주소에 {key}가 있는데 키가 없으면 422 key_missing, https 아닌 주소 · 모르는 칸은 422.
// 바깥으로 나가지 않는 시험이라 돌려 보기는 닿지 않는 주소로 오류가 적히는 것만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let topicId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const feed = (over: Json = {}): Json => ({
  requestId: randomUUID(),
  topicId,
  name: `행사 ${randomUUID().slice(0, 8)}`,
  url: 'https://127.0.0.1:9/events?serviceKey={key}&day={date}&_type=json',
  key: 'test-service-key',
  itemsPath: 'response.body.items.item',
  fields: {
    title: '{title}',
    line: '{addr1} {eventstartdate}',
    url: 'https://example.org/e/{contentid}',
    startsOn: '{eventstartdate}',
  },
  kind: 'event',
  sourceName: '시험 공공데이터',
  license: '공공누리 1유형',
  ...over,
});

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const topic = ok(
    await api.request('POST', '/api/search/topics', owner, {
      category: `축제${randomUUID().slice(0, 4)}`,
    }),
    201,
  );
  assert.equal(topic.status, 'active');
  topicId = topic.id;
});

after(async () => {
  await api.close();
});

describe('API 수집', () => {
  test('관리자만', async () => {
    assert.ok([401, 403].includes((await api.get('/api/search/feeds', TestUser.visitor)).status));
    const add = await api.request('POST', '/api/search/feeds', TestUser.visitor, feed());
    assert.ok([401, 403].includes(add.status));
  });

  test('더하면 키는 hasKey만 나가고, 같은 requestId는 처음 것', async () => {
    const body = feed();
    const made = ok(await api.request('POST', '/api/search/feeds', owner, body), 201);
    assert.equal(made.hasKey, true);
    assert.equal(made.status, 'active');
    assert.equal(JSON.stringify(made).includes('test-service-key'), false);
    const again = ok(await api.request('POST', '/api/search/feeds', owner, body), 201);
    assert.equal(again.id, made.id);
    const list = ok(await api.get('/api/search/feeds', owner));
    assert.ok(list.items.some((i: Json) => i.id === made.id && i.category));
  });

  test('{key}가 있는데 키가 없으면 422 key_missing · https 아님 · 모르는 칸은 422', async () => {
    const noKey = await api.request('POST', '/api/search/feeds', owner, feed({ key: undefined }));
    assert.equal(noKey.status, 422);
    assert.equal(noKey.json().reason, 'key_missing');
    const http = await api.request(
      'POST',
      '/api/search/feeds',
      owner,
      feed({ url: 'http://example.org/x' }),
    );
    assert.equal(http.status, 422);
    const odd = await api.request(
      'POST',
      '/api/search/feeds',
      owner,
      feed({ fields: { title: '{t}', line: '{l}', url: '{u}', price: '{p}' } }),
    );
    assert.equal(odd.status, 422);
  });

  test('돌려 보면 닿지 않은 까닭이 적히고, 멈추기는 version으로', async () => {
    const made = ok(await api.request('POST', '/api/search/feeds', owner, feed()), 201);
    const run = ok(await api.request('POST', `/api/search/feeds/${made.id}/run`, owner, {}), 201);
    assert.equal(run.saved, 0);
    assert.ok(run.error.length > 0);
    assert.equal(run.error.includes('test-service-key'), false);
    assert.ok(run.feed.lastRunAt);
    const paused = ok(
      await api.request('PATCH', `/api/search/feeds/${made.id}`, owner, {
        version: run.feed.version,
        status: 'paused',
      }),
    );
    assert.equal(paused.status, 'paused');
    const stale = await api.request('PATCH', `/api/search/feeds/${made.id}`, owner, {
      version: run.feed.version,
      status: 'active',
    });
    assert.equal(stale.status, 409);
    const cleared = await api.request('PATCH', `/api/search/feeds/${made.id}`, owner, {
      version: paused.version,
      key: '',
    });
    assert.equal(cleared.status, 422);
  });
});
