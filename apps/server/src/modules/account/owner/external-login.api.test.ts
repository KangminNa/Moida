import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';

// 외부 로그인 (확장 지점 login:<이름>). 쓰던 플러그인 login-github은 2026-11-28에 지웠다 (관리자 로그인은 메일 + 비밀번호).
// 확장 지점은 플러그인 API 약속이라 남긴다: 켜진 로그인 플러그인이 없을 때 보는 사람마다 닫혀 있는지 본다.
// (로그인 플러그인과 끝에서 끝까지 도는 테스트 · 돌아갈 곳 · state 확인은 그 플러그인과 함께 빠졌다. 새 로그인 플러그인을 넣으면 다시 쓴다)

let api: ApiClient;
let owner: TestUser;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('외부 로그인: 로그인 플러그인이 없을 때', () => {
  test('로그인 화면의 버튼이 없고, 없는 방법의 로그인 주소는 404', async () => {
    assert.deepEqual((await api.get('/api/auth/methods')).json(), { methods: [] });
    assert.equal((await api.get('/api/auth/login/github/start')).status, 404);
  });

  test('방문자 · write 기기는 연결 목록을 보지 못하고(403), 연결을 시작하지 못한다 (켠 방법이 없어 404)', async () => {
    const writer = await api.writeDevice(owner, 'external-login-writer');
    const cases: Readonly<Record<string, string>>[] = [{}, { authorization: `Bearer ${writer}` }];
    for (const headers of cases) {
      const listed = await api.request(
        'GET',
        '/api/auth/links',
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(listed.status, 403, listed.text);
      const started = await api.request(
        'GET',
        '/api/auth/links/github/start',
        TestUser.visitor,
        undefined,
        headers,
      );
      assert.equal(started.status, 404, started.text);
    }
  });

  test('관리자: 연결한 계정이 없고, 없는 방법의 연결 시작은 404', async () => {
    assert.deepEqual((await api.get('/api/auth/links', owner)).json(), { links: [] });
    assert.equal((await api.get('/api/auth/links/github/start', owner)).status, 404);
  });
});
