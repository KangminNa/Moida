import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 허브 (H1 2026-12-17, docs/허브.md): 허브 앱이 웹소켓 /api/hub로 붙어 hello하면 허브 한 줄이 생긴다.
// 관리자는 설정 › 컴퓨터에서 목록 · 이름 · 멈춤을 다룬다. 방문자 · write 기기는 403, 허브가 아닌 기기는 붙지 못한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let hubToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function hubNamed(name: string): Promise<Json> {
  const { hubs } = ok(await api.get('/api/hubs', owner));
  const found = (hubs as Json[]).find((h) => h.name === name);
  assert.ok(found, JSON.stringify(hubs));
  return found;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hubToken = await TestHub.device(api, owner, 'hub-api 노트북');
});

after(() => api.close());

describe('허브 (api/hubs, /api/hub)', () => {
  test('방문자 · write 기기는 목록을 못 본다 (403)', async () => {
    assert.equal((await api.get('/api/hubs', TestUser.visitor)).status, 403);
    const writer = await api.writeDevice(owner, 'hub-api-writer');
    const res = await api.request('GET', '/api/hubs', TestUser.visitor, undefined, {
      authorization: `Bearer ${writer}`,
    });
    assert.equal(res.status, 403);
  });

  test('허브가 아닌 기기 · 토큰 없음은 붙지 못한다', async () => {
    const writer = await api.writeDevice(owner, 'hub-api-writer2');
    await assert.rejects(TestHub.connect(api, 'nope'));
    const notHub = await TestHub.connect(api, writer);
    assert.equal((await notHub.next('refused')).code, 'forbidden');
    assert.equal(await notHub.closed(), 4003);
  });

  test('hello 전에 다른 메시지면 닫는다', async () => {
    const hub = await TestHub.connect(api, hubToken);
    hub.send('state', { l2: { ready: true, model: null } });
    assert.notEqual(await hub.closed(), -1);
  });

  test('hello하면 허브가 생기고 연결 · 손 · L2가 보인다. 끊으면 offline', async () => {
    const hub = await TestHub.ready(api, hubToken, { name: '첫 노트북' });
    const row = await hubNamed('첫 노트북');
    assert.deepEqual(
      [row.os, row.arch, row.online, row.paused, row.l2Ready, row.hands],
      ['macos', 'arm64', true, false, true, ['browser', 'files', 'shell', 'desktop']],
    );
    hub.close();
    await hub.closed();
    const online = async () => ok(await api.get(`/api/hubs/${row.id}`, owner)).online;
    for (let i = 0; i < 100 && (await online()); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await online(), false);
  });

  test('다시 붙어도 같은 허브. 이름은 웹에서 바꾼 것이 남는다', async () => {
    const before = await hubNamed('첫 노트북');
    const renamed = ok(
      await api.request('PATCH', `/api/hubs/${before.id}`, owner, { name: '작업 노트북' }),
    );
    assert.equal(renamed.name, '작업 노트북');
    const hub = await TestHub.ready(api, hubToken, { name: '첫 노트북' });
    const again = ok(await api.get(`/api/hubs/${before.id}`, owner));
    assert.deepEqual([again.name, again.online], ['작업 노트북', true]);
    hub.close();
  });

  test('관리자가 멈추면 허브가 grants로 받는다. 허브가 스스로 풀 수도 있다', async () => {
    const row = await hubNamed('작업 노트북');
    const hub = await TestHub.ready(api, hubToken);
    const paused = ok(
      await api.request('POST', `/api/hubs/${row.id}/pause`, owner, { paused: true }),
    );
    assert.equal(paused.paused, true);
    assert.equal((await hub.next('grants')).data.paused, true);
    hub.send('pause', { paused: false });
    assert.equal((await hub.next('grants')).data.paused, false);
    assert.equal(ok(await api.get(`/api/hubs/${row.id}`, owner)).paused, false);
    hub.close();
  });

  test('모르는 칸 · 종류는 error로 답하고 연결은 둔다', async () => {
    const hub = await TestHub.ready(api, hubToken);
    hub.send('state', { l2: { ready: true, model: null }, extra: 1 });
    assert.equal((await hub.next('error')).data.code, 'invalid_request');
    hub.send('state', { l2: { ready: false, model: null } });
    hub.send('pause', { paused: true });
    await hub.next('grants');
    const row = await hubNamed('작업 노트북');
    assert.deepEqual([row.l2Ready, row.paused], [false, true]);
    hub.send('pause', { paused: false });
    await hub.next('grants');
    hub.close();
  });

  test('모두 멈추기: 방문자 403, 관리자는 멈추지 않은 허브를 모두 멈추고 허브가 받는다 (H1d)', async () => {
    assert.equal((await api.request('POST', '/api/hubs/pause-all', TestUser.visitor)).status, 403);
    const hub = await TestHub.ready(api, hubToken);
    const { hubs } = ok(await api.request('POST', '/api/hubs/pause-all', owner));
    const own = (list: Json[]) => list.filter((h) => h.mine);
    assert.ok(own(hubs as Json[]).every((h) => h.paused));
    assert.equal((await hub.next('grants')).data.paused, true);
    const again = ok(await api.request('POST', '/api/hubs/pause-all', owner));
    assert.ok(
      own(again.hubs as Json[]).every((h) => h.paused),
      '두 번 눌러도 같다',
    );
    hub.send('pause', { paused: false });
    await hub.next('grants');
    hub.close();
  });
});
