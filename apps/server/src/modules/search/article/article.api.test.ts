import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';

// 검색 글 · 글 일 읽기 (Moida 3 S3, docs/검색.md 13b): 보는 사람별 결과.
// 글은 가입한 사람 · 관리자만, 글 일 목록은 관리자만, 글 일 하나는 가입한 사람 · 관리자.
// 검색 → 글 일 → 에이전트 → 글 저장 · 횟수의 흐름은 testing/search-write.api.test.ts

let api: ApiClient;
let owner: TestUser;
let reader: TestUser;

function ok(res: ApiResult, status = 200): Record<string, unknown> {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const site = await SearchSite.open(api, owner);
  reader = await site.reader(`articles${randomUUID().slice(0, 6)}`);
});
after(() => api.close());

describe('검색 글 읽기', () => {
  test('방문자: 글 · 글 일 모두 401', async () => {
    for (const path of ['/api/articles', `/api/articles/${randomUUID()}`, '/api/search/writes'])
      assert.ok([401, 403].includes((await api.get(path)).status), path);
    assert.ok([401, 403].includes((await api.get(`/api/search/writes/${randomUUID()}`)).status));
  });

  test('가입한 사람: 지난 글 목록, 없는 글 · 글 일은 404, 글 일 목록은 못 본다', async () => {
    const list = ok(await api.get('/api/articles', reader));
    assert.ok(Array.isArray(list.items));
    assert.equal((await api.get(`/api/articles/${randomUUID()}`, reader)).status, 404);
    assert.equal((await api.get(`/api/search/writes/${randomUUID()}`, reader)).status, 404);
    assert.ok([401, 403].includes((await api.get('/api/search/writes', reader)).status));
  });

  test('관리자: 글 일 목록 · 지난 글, 모양이 아닌 id는 400', async () => {
    assert.ok(Array.isArray(ok(await api.get('/api/search/writes', owner)).items));
    assert.ok(Array.isArray(ok(await api.get('/api/articles', owner)).items));
    assert.equal((await api.get('/api/articles/nope', owner)).status, 400);
  });
});
