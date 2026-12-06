import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';

// 플러그인 API: 보는 사람마다 정해진 것만 나가는지, 켜고 끄면 재시작 없이 바뀌는지, 비밀값이 새지 않는지.
// 켜기·설정도 API로 한다 (설치 마법사의 플러그인 단계와 관리 화면이 쓰는 길).

let api: ApiClient;
let owner: TestUser;
const TOKEN = 'ghp_never_leaks_123';

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.request('POST', '/api/plugins/messenger-telegram/disable', owner);
  await api.request('POST', '/api/plugins/browser-tabs/disable', owner);
});
after(() => api.close());

describe('GET /api/plugins', () => {
  test('방문자: 켜진 플러그인이 없으면 빈 목록', async () => {
    const res = await api.get('/api/plugins');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), { plugins: [] });
  });

  test('주인: 들어 있는 플러그인 전부와 설정 칸, 필요한 권한', async () => {
    const list = (await api.get('/api/plugins', owner)).json().plugins as Record<string, unknown>[];
    assert.deepEqual(
      list.map((p) => p.name),
      ['browser-tabs', 'code-github', 'email', 'messenger-telegram'],
    );
    const bot = list.find((p) => p.name === 'messenger-telegram') as Record<string, unknown>;
    assert.equal(bot.enabled, false);
    assert.deepEqual(bot.uses, [
      'table',
      'api',
      'menu',
      'chat',
      'action:connect',
      'event:task.chat.said',
      'event:task.approval.requested',
      'event:plugin.telegram.*',
    ]);
    const token = (bot.settings as Record<string, unknown>[]).find((s) => s.key === 'token');
    assert.deepEqual(token, {
      key: 'token',
      label: '봇 토큰',
      type: 'secret',
      required: true,
      help: '텔레그램 @BotFather에서 /newbot으로 만든 봇의 토큰',
      options: [],
      value: null,
      isSet: false,
      group: '',
      setAt: null,
    });
  });
});

/** 주인 목록에 보이는 browser-tabs 설정 칸 하나의 값 */
async function ownerValue(key: string): Promise<unknown> {
  const list = (await api.get('/api/plugins', owner)).json().plugins as Record<string, unknown>[];
  const tabs = list.find((p) => p.name === 'browser-tabs') as Record<string, unknown>;
  return (tabs.settings as Record<string, unknown>[]).find((s) => s.key === key)?.value;
}

// 공개하는 설정 칸은 지도 플러그인뿐이었다 (2026-12-05 S9에 지움): 지금 플러그인의 공개 설정은 빈 칸이다
describe('켜기 → 공개 설정', () => {
  test('방문자는 켜거나 설정할 수 없다 (403)', async () => {
    assert.equal((await api.request('POST', '/api/plugins/browser-tabs/enable')).status, 403);
    const res = await api.request('PUT', '/api/plugins/browser-tabs/settings', TestUser.visitor, {
      values: { autoRepair: 'false' },
    });
    assert.equal(res.status, 403);
  });

  test('켜고 값을 넣으면 재시작 없이 바뀌고, 공개하지 않는 칸은 공개 설정에 나가지 않는다', async () => {
    const enabled = await api.request('POST', '/api/plugins/browser-tabs/enable', owner);
    assert.deepEqual(enabled.json(), { name: 'browser-tabs', enabled: true });
    const saved = await api.request('PUT', '/api/plugins/browser-tabs/settings', owner, {
      values: { autoRepair: 'false' },
    });
    assert.equal(saved.status, 200);
    assert.equal(await ownerValue('autoRepair'), 'false');
    const res = await api.get('/api/plugins/browser-tabs/settings');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), { name: 'browser-tabs', ready: true, settings: {} });
  });

  test('없는 설정 칸이 섞여 있으면 404이고 아무것도 바뀌지 않는다', async () => {
    const res = await api.request('PUT', '/api/plugins/browser-tabs/settings', owner, {
      values: { autoRepair: 'true', nope: 'x' },
    });
    assert.equal(res.status, 404);
    assert.equal(await ownerValue('autoRepair'), 'false');
    // 되돌려 둔다: 같은 DB를 쓰는 뒤 파일(site-tools)이 저절로 고치기를 본다
    const back = await api.request('PUT', '/api/plugins/browser-tabs/settings', owner, {
      values: { autoRepair: 'true' },
    });
    assert.equal(back.status, 200);
  });

  test('방문자 목록에는 켜진 것만, 주인 전용 정보(설정 칸·권한)는 빠진다', async () => {
    const res = await api.get('/api/plugins');
    const writer = await api.writeDevice(owner, 'plugin-writer');
    const asWriter = await api.request('GET', '/api/plugins', TestUser.visitor, undefined, {
      authorization: `Bearer ${writer}`,
    });
    assert.deepEqual(asWriter.json(), res.json(), 'write 기기도 방문자와 같은 목록');
    const listed = res.json().plugins as Record<string, unknown>[];
    assert.deepEqual(
      listed.map((p) => p.name),
      ['browser-tabs'],
    );
    for (const key of ['settings', 'uses', 'missing'])
      assert.equal(key in (listed[0] as object), false, `주인 전용: ${key}`);
  });
});

describe('비밀값', () => {
  test('토큰은 어떤 응답에도 나오지 않고 "설정됨"으로만 보인다', async () => {
    await api.request('POST', '/api/plugins/messenger-telegram/enable', owner);
    const saved = await api.request('PUT', '/api/plugins/messenger-telegram/settings', owner, {
      values: { token: TOKEN },
    });
    assert.equal(saved.text.includes(TOKEN), false);

    const ownerList = await api.get('/api/plugins', owner);
    assert.equal(ownerList.text.includes(TOKEN), false);
    const bot = (ownerList.json().plugins as Record<string, unknown>[]).find(
      (p) => p.name === 'messenger-telegram',
    ) as Record<string, unknown>;
    const token = (bot.settings as Record<string, unknown>[]).find((s) => s.key === 'token');
    assert.equal(token?.value, null);
    assert.equal(token?.isSet, true);
    assert.deepEqual(bot.missing, ['siteUrl'], '필수인데 빈 것은 바깥 주소뿐');

    const publicSettings = await api.get('/api/plugins/messenger-telegram/settings');
    assert.deepEqual(publicSettings.json(), {
      name: 'messenger-telegram',
      ready: false,
      settings: {},
    });
    assert.equal(publicSettings.text.includes(TOKEN), false);
  });
});

describe('관리 동작', () => {
  test('주인은 관리 동작을 부르고 결과를 받는다, 없는 동작은 404', async () => {
    const res = await api.request('POST', '/api/plugins/messenger-telegram/actions/connect', owner);
    assert.equal(res.status, 200);
    assert.equal(typeof res.json().ok, 'boolean');
    assert.equal(typeof res.json().message, 'string');
    assert.equal(res.text.includes(TOKEN), false);
    const missing = await api.request(
      'POST',
      '/api/plugins/messenger-telegram/actions/nothing',
      owner,
    );
    assert.equal(missing.status, 404);
  });
});

describe('끄기와 없는 플러그인', () => {
  test('끄면 공개 설정이 404, 오류 모양은 { code, message }', async () => {
    await api.request('POST', '/api/plugins/browser-tabs/disable', owner);
    await api.request('POST', '/api/plugins/messenger-telegram/disable', owner);
    const res = await api.get('/api/plugins/browser-tabs/settings');
    assert.equal(res.status, 404);
    assert.deepEqual(res.json(), {
      code: 'not_found',
      message: '켜지 않은 플러그인이에요: browser-tabs',
    });
  });

  test('들어 있지 않은 플러그인도 404', async () => {
    const res = await api.get('/api/plugins/nothing-here/settings');
    assert.equal(res.status, 404);
    assert.equal(res.json().code, 'not_found');
  });
});
