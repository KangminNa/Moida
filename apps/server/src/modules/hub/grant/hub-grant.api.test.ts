import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 허브 권한 (H1 2026-12-17): 사람이 웹에서 손 × 대상 × read/write를 준다 (원칙 7). 대상은 다듬어 둔다
// (사이트는 호스트, 폴더는 절대 경로). 같은 손 · 대상을 다시 주면 앞의 것을 거두고 새로. 허브는 grants로 바로 받는다.
// 그 컴퓨터에서 끄면(grant.off) local_off가 되고, 사람이 다시 켜야 산다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let hubId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const grant = (body: Json, as: TestUser = owner) =>
  api.request('POST', `/api/hubs/${hubId}/grants`, as, body);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hub = await TestHub.ready(api, await TestHub.device(api, owner, 'grant 노트북'), {
    name: '권한 노트북',
  });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '권한 노트북')?.id;
  assert.ok(hubId);
});

after(() => {
  hub.close();
  return api.close();
});

describe('허브 권한 (api/hubs/:id/grants, api/hub-grants)', () => {
  test('방문자 · write 기기는 주지 못한다', async () => {
    assert.equal((await grant({ hand: 'desktop', mode: 'read' }, TestUser.visitor)).status, 403);
    const writer = await api.writeDevice(owner, 'grant-writer');
    const res = await api.request(
      'POST',
      `/api/hubs/${hubId}/grants`,
      TestUser.visitor,
      { hand: 'desktop', mode: 'read' },
      { authorization: `Bearer ${writer}` },
    );
    assert.equal(res.status, 403);
  });

  test('앱은 이름으로, 폴더는 절대 경로로. 틀린 대상 · 없앤 browser 손은 422 (H4f)', async () => {
    const view = ok(await grant({ hand: 'desktop', target: ' chrome ', mode: 'write' }), 201);
    const pushed = await hub.next('grants');
    assert.deepEqual(
      pushed.data.grants.map((g: Json) => [g.hand, g.target, g.mode]),
      [['desktop', 'chrome', 'write']],
    );
    assert.equal(view.grants.length, 1);
    ok(await grant({ hand: 'files', target: '/Users/me/문서/', mode: 'read' }), 201);
    await hub.next('grants');
    assert.equal((await grant({ hand: 'files', target: '../etc', mode: 'read' })).status, 422);
    const old = await grant({ hand: 'browser', target: 'mail.google.com', mode: 'read' });
    assert.equal(old.status, 422);
    assert.match(JSON.stringify(old.json()), /desktop/);
    assert.equal((await grant({ hand: 'mouse', mode: 'read' })).status, 422);
  });

  test('같은 손 · 대상을 다시 주면 하나만 남는다', async () => {
    const view = ok(await grant({ hand: 'desktop', target: 'chrome', mode: 'read' }), 201);
    await hub.next('grants');
    const mails = view.grants.filter((g: Json) => g.target === 'chrome');
    assert.deepEqual(
      mails.map((g: Json) => g.mode),
      ['read'],
    );
  });

  test('허브가 끄면 localOff, 거두고 다시 켤 수 있다', async () => {
    const { grants } = ok(await api.get(`/api/hubs/${hubId}`, owner));
    const files = (grants as Json[]).find((g) => g.hand === 'files');
    assert.ok(files);
    hub.send('grant.off', { grantId: files.id });
    const off = await hub.next('grants');
    assert.equal(off.data.grants.find((g: Json) => g.id === files.id).localOff, true);
    const restored = ok(await api.request('POST', `/api/hub-grants/${files.id}/restore`, owner));
    await hub.next('grants');
    assert.equal(restored.grants.find((g: Json) => g.id === files.id).localOff, false);
    const revoked = ok(await api.request('POST', `/api/hub-grants/${files.id}/revoke`, owner));
    await hub.next('grants');
    assert.equal(
      revoked.grants.some((g: Json) => g.id === files.id),
      false,
    );
    assert.equal(
      (await api.request('POST', `/api/hub-grants/${files.id}/restore`, owner)).status,
      422,
    );
  });
});
