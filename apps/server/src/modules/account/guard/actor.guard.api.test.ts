import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';

// 다른 사이트에서 온 GET (GET 정리 G1, 2026-12-06): SameSite=Lax 쿠키가 링크 이동에 실려도
// 쿠키를 보지 않고 방문자로 둔다. 같은 사이트 · 주소창(none) · 머리글 없음(옛 브라우저 · 서버의 읽기)은 그대로.
// 바깥 사이트가 보내 주는 로그인 흐름(@CrossSiteEntry)만 쿠키를 본다

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(() => api.close());

const from = (fetchSite: string) => ({ 'sec-fetch-site': fetchSite });

describe('다른 사이트에서 온 GET', () => {
  test('관리자: 같은 사이트 · 주소창 · 머리글 없음은 로그인, 다른 사이트는 방문자', async () => {
    for (const fetchSite of ['same-origin', 'same-site', 'none']) {
      const res = await api.request('GET', '/api/auth/me', owner, undefined, from(fetchSite));
      assert.equal(res.status, 200, `${fetchSite}: ${res.text}`);
    }
    assert.equal((await api.get('/api/auth/me', owner)).status, 200);
    const cross = await api.request('GET', '/api/auth/me', owner, undefined, from('cross-site'));
    assert.equal(cross.status, (await api.get('/api/auth/me')).status);
    assert.notEqual(cross.status, 200);
  });

  test('회원: 다른 사이트에서 온 GET은 방문자, 쓰기(POST)는 다른 사이트에서 막힌다', async () => {
    const member = await site.reader(`Cross${randomUUID().slice(0, 6)}`);
    const same = await api.request(
      'GET',
      '/api/members/me',
      member,
      undefined,
      from('same-origin'),
    );
    assert.equal(same.status, 200, same.text);
    const cross = await api.request(
      'GET',
      '/api/members/me',
      member,
      undefined,
      from('cross-site'),
    );
    assert.equal(cross.status, 401, cross.text);
    const post = await api.request('POST', '/api/members/logout', member, {}, from('cross-site'));
    assert.equal(post.status, 403, post.text);
    assert.equal(
      (await api.get('/api/members/me', member)).status,
      200,
      '막힌 쓰기는 로그아웃하지 않는다',
    );
  });

  test('로그인 흐름의 입구는 다른 사이트에서 와도 쿠키를 본다', async () => {
    // 커넥터 OAuth의 돌아오는 곳: 관리자가 아니면 403, 관리자면 state가 없어 커넥터 화면으로 302
    const path = '/api/external-tools/oauth/callback';
    const visitor = await api.request('GET', path, TestUser.visitor, undefined, from('cross-site'));
    assert.equal(visitor.status, 403, visitor.text);
    const back = await api.request('GET', path, owner, undefined, from('cross-site'));
    assert.equal(back.status, 302, back.text);
    assert.match(back.location ?? '', /oauth_error=/);
  });
});
