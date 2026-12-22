import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';

// 지난 세션을 고르는 방법 (C5a). 보는 사람별: 주인만 바꾼다. 방문자 401 · 403, 기기 토큰 403.
// 고른 방법이 러너의 카드에 걸리는지는 plan/session-choose.api.test.ts
describe('고르는 방법', () => {
  let api: ApiClient;
  let owner: TestUser;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
  });
  after(() => api.close());

  const put = (who: TestUser | undefined, choose: string, requestId = randomUUID()) =>
    api.request('POST', '/api/sessions/plan-prefs', who, { requestId, choose });
  const chooseNow = async () =>
    (await api.get('/api/sessions/plan-stats?for=chat', owner)).json().choose;

  test('주인: 기본은 빠른 모델, 마지막에 고른 것이 지금 것', async () => {
    assert.equal(await chooseNow(), 'model');
    const requestId = randomUUID();
    const res = await put(owner, 'score', requestId);
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(res.json(), { choose: 'score' });
    assert.equal((await put(owner, 'model')).status, 201);
    assert.equal((await put(owner, 'score', requestId)).json().choose, 'model', '같은 요청');
    assert.equal(await chooseNow(), 'model');
    assert.equal((await put(owner, 'random')).status, 400);
  });

  test('방문자 · 기기는 바꾸지 못한다', async () => {
    assert.ok([401, 403].includes((await put(undefined, 'score')).status));
    const token = await api.connectDevice(owner, `C5 고르기 ${randomUUID().slice(0, 6)}`);
    const res = await api.request(
      'POST',
      '/api/sessions/plan-prefs',
      undefined,
      { requestId: randomUUID(), choose: 'score' },
      { authorization: `Bearer ${token}` },
    );
    assert.ok([401, 403].includes(res.status));
    assert.equal(await chooseNow(), 'model');
  });
});
