import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';

// 회원의 작업 (docs/작업장.md 12.5): 회원 로그인만 (방문자 · 관리자는 401), 참여하지 않은 작업은 404,
// 쓰기는 같은 사이트에서만 (다른 사이트 403)

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(() => api.close());

describe('회원의 작업', () => {
  test('방문자 · 관리자는 401, 회원은 빈 목록', async () => {
    assert.equal((await api.get('/api/w/rooms')).status, 401);
    assert.equal((await api.get('/api/w/rooms', owner)).status, 401);
    const member = await site.reader(`Mine${randomUUID().slice(0, 6)}`);
    const mine = await api.get('/api/w/rooms', member);
    assert.equal(mine.status, 200, mine.text);
    assert.deepEqual(mine.json().items, []);
  });

  test('참여하지 않은 작업은 404, 틀린 토큰은 400 · 404, 다른 사이트의 쓰기는 403', async () => {
    const room = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name: '숨은 작업',
    });
    const member = await site.reader(`Hide${randomUUID().slice(0, 6)}`);
    assert.equal((await api.get(`/api/w/rooms/${room.json().id}`, member)).status, 404);
    assert.equal(
      (await api.request('POST', '/api/w/join', member, { token: 'short' })).status,
      400,
    );
    assert.equal(
      (await api.request('POST', '/api/w/join', member, { token: 'a'.repeat(43) })).status,
      404,
    );
    const cross = await api.request(
      'POST',
      '/api/w/join',
      member,
      { token: 'a'.repeat(43) },
      { 'sec-fetch-site': 'cross-site' },
    );
    assert.equal(cross.status, 403);
  });
});
