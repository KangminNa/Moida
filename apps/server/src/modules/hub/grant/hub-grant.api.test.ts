import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 허브 권한 (H1 2026-12-17): 사람이 웹에서 손 × 대상 × read/write를 준다 (원칙 7). 대상은 다듬어 둔다
// (사이트는 호스트, 폴더는 절대 경로). 같은 손 · 대상을 다시 주면 앞의 것을 거두고 새로. 허브는 grants로 바로 받는다.
// 그 컴퓨터에서 끄면(grant.off) local_off가 되고, 사람이 다시 켜야 산다.
// 새 앱(hello의 confirms)이면 준 권한은 그 컴퓨터에서 허용(grant.answer)해야 켜진다 (5z-4장)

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

  test('앱의 사람이 직접 주면(grant.give) 다시 묻지 않고 켜진다. 자기 컴퓨터에만 닿는다', async () => {
    const pc = await TestHub.ready(api, await TestHub.device(api, owner, 'give 노트북'), {
      name: '직접 주는 노트북',
      confirms: true,
    });
    try {
      pc.send('grant.give', { hand: 'files', target: '/Users/me/work/', mode: 'write' });
      const { data } = await pc.next('grants');
      assert.deepEqual(
        [data.grants.map((g: Json) => [g.hand, g.target, g.mode]), data.waits],
        [[['files', '/Users/me/work', 'write']], []],
      );
      // 고른 폴더 안의 명령 실행도 앱에서 준다 (2026-12-29)
      pc.send('grant.give', { hand: 'shell', target: '/Users/me/work', mode: 'write' });
      const shell = (await pc.next('grants')).data.grants.find((g: Json) => g.hand === 'shell');
      assert.deepEqual([shell?.target, shell?.mode], ['/Users/me/work', 'write']);
      const { hubs } = ok(await api.get('/api/hubs', owner));
      const other = (hubs as Json[]).find((h) => h.id === hubId);
      assert.ok(!other?.grants.some((g: Json) => g.target === '/Users/me/work'));
      for (const bad of [
        { hand: 'files', target: '../etc', mode: 'write' },
        { hand: 'shell', target: '', mode: 'write' },
        { hand: 'shell', target: '  ', mode: 'write' },
        { hand: 'shell', target: '/', mode: 'write' },
        { hand: 'shell', target: 'C:\\', mode: 'write' },
      ]) {
        pc.send('grant.give', bad);
        assert.notEqual((await pc.next('error')).data.code, 'internal');
      }
    } finally {
      pc.close();
    }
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

describe('새 권한은 그 컴퓨터에서 허용해야 켜진다 (5z-4장)', () => {
  let pc: TestHub;
  let pcId: string;
  let token: string;
  const post = (path: string, body: Json = {}) => api.request('POST', path, owner, body);
  const give = async (body: Json) => {
    const view = ok(await post(`/api/hubs/${pcId}/grants`, body), 201);
    const pushed = (await pc.next('grants')).data;
    assert.deepEqual(
      pushed.waits.map((w: Json) => w.id),
      view.waits.map((w: Json) => w.id),
    );
    return view;
  };
  const answer = async (grantId: string, yes: boolean) => {
    pc.send('grant.answer', { grantId, ok: yes });
    await pc.next('grants');
    return ok(await api.get(`/api/hubs/${pcId}`, owner));
  };
  const targets = (list: Json[]) => list.map((g) => `${g.target}:${g.mode}`);

  before(async () => {
    token = await TestHub.device(api, owner, 'grant 확인 PC');
    pc = await TestHub.ready(api, token, { name: '확인 PC', confirms: true });
    const { hubs } = ok(await api.get('/api/hubs', owner));
    pcId = (hubs as Json[]).find((h) => h.name === '확인 PC')?.id;
  });
  after(() => pc.close());

  test('허용하면 켜지고 거절하면 없어진다', async () => {
    const folder = { hand: 'files', target: '/Users/me/code', mode: 'read' };
    const given = await give(folder);
    assert.deepEqual([given.grants, targets(given.waits)], [[], ['/Users/me/code:read']]);
    const on = await answer(given.waits[0].id, true);
    assert.deepEqual([targets(on.grants), on.waits], [['/Users/me/code:read'], []]);

    const app = await give({ hand: 'desktop', target: 'chrome', mode: 'write' });
    const no = await answer(app.waits[0].id, false);
    assert.deepEqual([targets(no.grants), no.waits], [['/Users/me/code:read'], []]);
    // 거절한 권한에 늦게 온 허용은 켜지 않는다
    assert.deepEqual(targets((await answer(app.waits[0].id, true)).grants), [
      '/Users/me/code:read',
    ]);
  });

  test('넓히면 다시 묻고, 켜진 권한 안이면 바로 켜진다', async () => {
    const wide = await give({ hand: 'files', target: '/Users/me/code', mode: 'write' });
    assert.deepEqual([wide.grants, targets(wide.waits)], [[], ['/Users/me/code:write']]);
    // 기다리는 권한은 안쪽 권한의 근거가 되지 않는다
    const inner = await give({ hand: 'files', target: '/Users/me/code/a', mode: 'write' });
    assert.equal(inner.waits.length, 2);
    await answer(inner.waits.find((w: Json) => w.target.endsWith('/a')).id, false);
    await answer(wide.waits[0].id, true);
    const inside = await give({ hand: 'files', target: '/Users/me/code/a', mode: 'read' });
    assert.deepEqual(targets(inside.grants), ['/Users/me/code:write', '/Users/me/code/a:read']);
    assert.deepEqual(inside.waits, []);
  });

  test('그 컴퓨터에서 끈 권한을 웹에서 다시 켜도 묻는다. 다른 허브의 답은 받지 않는다', async () => {
    const { grants } = ok(await api.get(`/api/hubs/${pcId}`, owner));
    const { id } = (grants as Json[]).find((g) => g.mode === 'write') as Json;
    pc.send('grant.off', { grantId: id });
    await pc.next('grants');
    const back = ok(await post(`/api/hub-grants/${id}/restore`));
    await pc.next('grants');
    assert.deepEqual(targets(back.waits), ['/Users/me/code:write']);
    hub.send('grant.answer', { grantId: id, ok: true });
    assert.equal((await hub.next('error')).data.code, 'forbidden');
    assert.equal(ok(await api.get(`/api/hubs/${pcId}`, owner)).waits.length, 1);
    // 기다리는 권한 안에서는 팀원에게 허락하지 못한다
    const share = { hand: 'files', target: '/Users/me/code', mode: 'write', term: 'hour' };
    const denied = await post(`/api/hubs/${pcId}/shares`, { ...share, personId: null });
    assert.notEqual(denied.status, 201);
    await answer(id, true);
  });

  test('꺼져 있을 때 준 권한도 기다리고, 옛 앱으로 돌아가면 준 때 바로 켜진다', async () => {
    pc.close();
    await pc.closed();
    const away = ok(
      await post(`/api/hubs/${pcId}/grants`, { hand: 'desktop', target: 'excel', mode: 'read' }),
      201,
    );
    assert.deepEqual(targets(away.waits), ['excel:read']);
    // 옛 앱에는 모르는 칸을 보내지 않고, 기다리는 권한이 켜진 것처럼 가지도 않는다
    const old = await TestHub.connect(api, token);
    old.send('hello', {
      name: '확인 PC',
      os: 'macos',
      arch: 'arm64',
      appVersion: '0.1.0',
      hands: ['files', 'desktop'],
      l2: { ready: true, model: 'claude-haiku' },
    });
    const first = (await old.next('grants')).data;
    assert.equal('waits' in first, false);
    assert.equal(targets(first.grants).includes('excel:read'), false);
    const given = ok(
      await post(`/api/hubs/${pcId}/grants`, { hand: 'desktop', target: 'excel', mode: 'read' }),
      201,
    );
    assert.deepEqual([given.waits, targets(given.grants).includes('excel:read')], [[], true]);
    old.close();
  });
});
