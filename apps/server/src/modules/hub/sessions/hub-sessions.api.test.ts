import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 웹의 세션 탭 (L1 2026-12-20, docs/허브.md 5k): 앱이 sessions.state로 알린 마지막 상태를 서버 메모리에 두고 보여 준다.
// 웹의 켜기 · 가져오기는 앱에 sessions.set · sessions.import로 보낸다. 실제로 하는 것은 앱이다. 관리자만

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

const STATE = {
  tools: [{ tool: 'claude_code', label: 'Claude Code', files: 3, bytes: 300, due: 1 }],
  recent: [
    { tool: 'codex', name: '로그인 고치기', bytes: 100, at: '2026-12-20T01:00:00Z', sent: true },
  ],
  busy: null,
  last: { at: '2026-12-20T01:00:00Z', sent: 2, same: 1, failed: 0, stopped: null },
  auto: { on: false, since: null, tools: ['claude_code'], nextAt: null, cliToo: false },
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hub = await TestHub.ready(api, await TestHub.device(api, owner, 'sessions 노트북'), {
    name: '세션 노트북',
  });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '세션 노트북')?.id;
  assert.ok(hubId);
});

after(() => {
  hub.close();
  return api.close();
});

describe('웹의 세션 탭 (api/hubs/:id/sessions)', () => {
  test('방문자는 보지도 누르지도 못한다', async () => {
    assert.equal((await api.get(`/api/hubs/${hubId}/sessions`, TestUser.visitor)).status, 403);
    const res = await api.request(
      'POST',
      `/api/hubs/${hubId}/sessions/import`,
      TestUser.visitor,
      {},
    );
    assert.equal(res.status, 403);
  });

  test('앱이 알리기 전에는 state가 null, 알리면 그대로 보인다', async () => {
    const before = ok(await api.get(`/api/hubs/${hubId}/sessions`, owner));
    assert.deepEqual([before.online, before.state], [true, null]);
    hub.send('sessions.state', STATE);
    for (let i = 0; i < 50; i += 1) {
      const view = ok(await api.get(`/api/hubs/${hubId}/sessions`, owner));
      if (view.state) {
        assert.deepEqual(view.state, STATE);
        assert.ok(view.at);
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.fail('sessions.state가 보이지 않았다');
  });

  test('켜기 · 가져오기는 앱에 보낸다. 틀린 from · 도구는 400', async () => {
    ok(
      await api.request('POST', `/api/hubs/${hubId}/sessions/auto`, owner, {
        on: true,
        from: 'now',
        tools: ['codex'],
      }),
    );
    const set = await hub.next('sessions.set');
    assert.deepEqual(set.data, { on: true, from: 'now', tools: ['codex'] });
    ok(await api.request('POST', `/api/hubs/${hubId}/sessions/import`, owner, {}));
    await hub.next('sessions.import');
    const bad = (body: Json) =>
      api.request('POST', `/api/hubs/${hubId}/sessions/auto`, owner, body);
    assert.equal((await bad({ on: true, from: 'yesterday' })).status, 400);
    assert.equal((await bad({ on: true, tools: ['cursor'] })).status, 400);
  });

  test('앱이 꺼지면 state를 감추고 누름은 409 offline', async () => {
    hub.close();
    await hub.closed();
    for (let i = 0; i < 50; i += 1) {
      const view = ok(await api.get(`/api/hubs/${hubId}/sessions`, owner));
      if (!view.online) {
        assert.equal(view.state, null);
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    const res = await api.request('POST', `/api/hubs/${hubId}/sessions/import`, owner, {});
    assert.equal(res.status, 409, res.text);
    assert.equal(res.json().reason, 'offline');
  });
});
