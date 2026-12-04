import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';

// 쓸 수 있는 횟수 설정 (Moida 3 S3, docs/검색.md 13b): 공간마다 한 줄, 없으면 기본값(무료 10 · 주마다 3 · 공간 하루 새 글 100)과 version 0.
// 관리자만 읽고 바꾼다. 낡은 version은 409. 가입한 사람의 남은 횟수는 내 정보(me)의 quota

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const put = (body: Json) => api.request('PUT', '/api/search/quota', owner, body);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
});
after(() => api.close());

describe('검색 횟수 설정', () => {
  test('저장 전에는 기본값과 version 0', async () => {
    const now = ok(await api.get('/api/search/quota', owner));
    // 같은 테스트 DB의 다른 파일이 먼저 저장했을 수 있다: 저장 전일 때만 기본값을 본다
    if (now.version === 0)
      assert.deepEqual(now, {
        freeTotal: 10,
        weekly: 3,
        spaceDaily: 100,
        lettersAuto: false,
        subscriptionsMax: 1,
        collectsDaily: 30,
        requestsOpen: 3,
        version: 0,
      });
    else assert.ok(now.version >= 1);
  });

  test('바꾸면 판이 오르고, 낡은 판은 409, 범위 밖은 400', async () => {
    const seen = ok(await api.get('/api/search/quota', owner)).version;
    const saved = ok(
      await put({
        freeTotal: 5,
        weekly: 2,
        spaceDaily: 50,
        lettersAuto: false,
        subscriptionsMax: 1,
        collectsDaily: 30,
        requestsOpen: 3,
        version: seen,
      }),
    );
    assert.equal(saved.freeTotal, 5);
    assert.equal(saved.version, seen + 1);
    assert.equal(
      (
        await put({
          freeTotal: 6,
          weekly: 2,
          spaceDaily: 50,
          lettersAuto: false,
          subscriptionsMax: 1,
          collectsDaily: 30,
          requestsOpen: 3,
          version: seen,
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await put({
          freeTotal: -1,
          weekly: 2,
          spaceDaily: 50,
          lettersAuto: false,
          subscriptionsMax: 1,
          collectsDaily: 30,
          requestsOpen: 3,
          version: saved.version,
        })
      ).status,
      400,
    );
    const again = ok(
      await put({
        freeTotal: 10,
        weekly: 3,
        spaceDaily: 100,
        lettersAuto: false,
        subscriptionsMax: 1,
        collectsDaily: 30,
        requestsOpen: 3,
        version: saved.version,
      }),
    );
    assert.equal(again.version, saved.version + 1);
  });

  test('방문자 · 가입한 사람은 읽지도 바꾸지도 못한다', async () => {
    const reader = await site.reader('quota-reader');
    for (const who of [TestUser.visitor, reader]) {
      assert.ok([401, 403].includes((await api.get('/api/search/quota', who)).status));
      const res = await api.request('PUT', '/api/search/quota', who, {
        freeTotal: 99,
        weekly: 9,
        spaceDaily: 9,
        lettersAuto: false,
        subscriptionsMax: 1,
        collectsDaily: 30,
        requestsOpen: 3,
        version: 0,
      });
      assert.ok([401, 403].includes(res.status));
    }
  });

  test('가입한 사람의 남은 횟수는 설정을 따른다', async () => {
    const reader = await site.reader('quota-left');
    const me = ok(await api.get('/api/readers/me', reader));
    const now = ok(await api.get('/api/search/quota', owner));
    assert.equal(me.quota.freeLeft, now.freeTotal);
  });
});
