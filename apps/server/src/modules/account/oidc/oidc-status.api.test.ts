import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';

// Penpot 로그인 점검: 주인만, 서명 키 수와 관리자 메일 유무
let api: ApiClient;
let owner: TestUser;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

test('주인: 서명 키가 있고 관리자 로그인 아이디가 메일이다', async () => {
  const res = await api.get('/api/oidc-status', owner);
  assert.equal(res.status, 200, res.text);
  const view = res.json() as { signingKeys: number; ownerEmail: boolean };
  assert.ok(view.signingKeys >= 1);
  assert.equal(view.ownerEmail, true);
});

test('방문자는 볼 수 없다', async () => {
  const res = await api.get('/api/oidc-status');
  assert.ok(res.status === 401 || res.status === 403, res.text);
});
