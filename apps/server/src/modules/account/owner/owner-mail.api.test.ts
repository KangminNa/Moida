import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';

// 로그인 메일 바꾸기 (2026-11-26, 2026-12-16부터 인증코드 없이 지금 비밀번호만).
// 보는 사람별: 방문자(401) · 관리자(바꾸기). 비밀번호 찾기의 메일 길은 지웠다 (404)

let api: ApiClient;
let owner: TestUser;
const EMAIL = ApiClient.OWNER_LOGIN;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(async () => {
  await api.close();
});

describe('비밀번호를 잊었을 때', () => {
  test('메일 인증코드 길은 없다 (서버의 pnpm run owner reset-password만)', async () => {
    for (const path of [
      '/api/auth/password/code',
      '/api/auth/password/reset',
      '/api/auth/email/code',
    ])
      assert.equal(
        (await api.request('POST', path, TestUser.visitor, { email: EMAIL })).status,
        404,
        path,
      );
  });
});

describe('로그인 메일 바꾸기 (관리자)', () => {
  test('지금 비밀번호가 맞아야 바뀌고, 로그인은 그대로다', async () => {
    const next = 'admin-next@example.com';
    const change = (body: object, as = owner) =>
      api.request('PUT', '/api/auth/email', as, { email: next, ...body });
    const password = ApiClient.OWNER_PASSWORD;
    assert.equal((await change({ password }, TestUser.visitor)).status, 401);
    assert.equal((await change({ password: '틀린 지금 비밀번호예요' })).status, 400);
    assert.equal((await change({ email: 'not-mail', password })).status, 400);
    const res = await change({ password });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json().login, next);
    assert.equal((await api.get('/api/auth/me', owner)).status, 200, '로그인은 그대로');
    assert.equal((await api.login(next, password)).status, 200);
    // 되돌려 둔다 (같은 DB를 쓰는 다른 테스트가 처음 메일로 로그인한다)
    const back = await api.request('PUT', '/api/auth/email', owner, { email: EMAIL, password });
    assert.equal(back.status, 200, back.text);
  });
});
