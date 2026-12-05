import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';

// 작업 (docs/작업장.md 12.4): 관리자만 만들고 고치고 보관한다. 종류(blog · design)는 만들 때 정하고 바꾸지 않는다.
// 방문자 · 회원은 관리 길에 닿지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
});
after(() => api.close());

describe('작업', () => {
  test('만들기: 종류 · 이름, 같은 requestId는 처음 것', async () => {
    const requestId = randomUUID();
    const body = { requestId, kind: 'blog', name: '  봄 소식  ', goal: '봄 글 셋' };
    const made = ok(await api.request('POST', '/api/rooms', owner, body), 201);
    assert.equal(made.kind, 'blog');
    assert.equal(made.name, '봄 소식');
    assert.equal(made.archived, false);
    const again = ok(await api.request('POST', '/api/rooms', owner, body), 201);
    assert.equal(again.id, made.id);
    const list = ok(await api.get('/api/rooms', owner));
    assert.ok((list.items as Json[]).some((r) => r.id === made.id));
  });

  test('틀린 종류 · 빈 이름 · 없는 프로젝트', async () => {
    const bad = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'video',
      name: '영상',
    });
    assert.equal(bad.status, 422, bad.text);
    assert.equal(bad.json().reason, 'room_kind');
    const empty = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
    });
    assert.equal(empty.status, 400, empty.text);
    const ghost = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: '시안',
      projectId: randomUUID(),
    });
    assert.equal(ghost.status, 404, ghost.text);
  });

  test('고치기 · 보관: version이 낡으면 409, 종류는 바뀌지 않는다', async () => {
    const made = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'design',
        name: '시안',
      }),
      201,
    );
    const edited = ok(
      await api.request('PATCH', `/api/rooms/${made.id}`, owner, {
        version: made.version,
        name: '첫 화면 시안',
        kind: 'blog',
        archived: true,
      }),
    );
    assert.equal(edited.name, '첫 화면 시안');
    assert.equal(edited.kind, 'design');
    assert.equal(edited.archived, true);
    const stale = await api.request('PATCH', `/api/rooms/${made.id}`, owner, {
      version: made.version,
      name: '늦은 이름',
    });
    assert.equal(stale.status, 409, stale.text);
    const one = ok(await api.get(`/api/rooms/${made.id}`, owner));
    assert.equal(one.room.name, '첫 화면 시안');
    assert.deepEqual(one.grants, []);
    assert.equal(one.joinLink, null);
  });

  test('방문자 · 회원은 닿지 않는다', async () => {
    const member = await site.reader(`Room${randomUUID().slice(0, 6)}`);
    for (const who of [TestUser.visitor, member]) {
      assert.ok([401, 403].includes((await api.get('/api/rooms', who)).status));
      const res = await api.request('POST', '/api/rooms', who, {
        requestId: randomUUID(),
        kind: 'blog',
        name: '몰래',
      });
      assert.ok([401, 403].includes(res.status), res.text);
    }
  });
});
