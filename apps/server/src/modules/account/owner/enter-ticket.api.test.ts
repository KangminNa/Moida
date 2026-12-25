import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';

// 허브 앱의 콘솔 바로 들어가기 (2026-12-18, docs/허브.md 5f장): 허브 기기만 입장권을 받고,
// 입장권은 한 번 · 60초, 쓰면 로그인 쿠키가 생기고 돌아갈 곳은 이 사이트 안의 경로만.

let api: ApiClient;
let owner: TestUser;
let hubToken: string;
/** 같은 DB에서 다시 돌려도 기기 이름이 겹치지 않게 */
const run = Date.now().toString(36);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hubToken = await api.connectDevice(owner, `enter 노트북 ${run}`, 'hub');
});
after(() => api.close());

async function ticketOf(token: string): Promise<string> {
  const res = await api.request('POST', '/api/auth/enter-tickets', TestUser.visitor, undefined, {
    authorization: `Bearer ${token}`,
  });
  assert.equal(res.status, 200, res.text);
  const body = res.json() as { ticket: string; expiresAt: string };
  assert.ok(body.ticket.length >= 40);
  assert.ok(Date.parse(body.expiresAt) - Date.now() <= 60_000);
  return body.ticket;
}

describe('콘솔 입장권', () => {
  test('방문자 · 관리자 쿠키 · write 기기는 입장권을 받지 못한다 (403)', async () => {
    const writer = await api.writeDevice(owner, `enter-writer ${run}`);
    assert.equal((await api.request('POST', '/api/auth/enter-tickets')).status, 403);
    assert.equal((await api.request('POST', '/api/auth/enter-tickets', owner)).status, 403);
    const byWriter = await api.request(
      'POST',
      '/api/auth/enter-tickets',
      TestUser.visitor,
      undefined,
      { authorization: `Bearer ${writer}` },
    );
    assert.equal(byWriter.status, 403, byWriter.text);
  });

  test('허브: 입장권으로 들어가면 로그인 쿠키가 생기고 돌아갈 곳으로, 두 번째는 로그인 화면으로', async () => {
    const ticket = await ticketOf(hubToken);
    const back = encodeURIComponent('/admin?pc=01a2891b-0000-7000-8000-000000000001');
    const first = await api.get(`/api/auth/enter?ticket=${ticket}&return=${back}`);
    assert.equal(first.status, 302, first.text);
    assert.equal(first.location, '/admin?pc=01a2891b-0000-7000-8000-000000000001');
    const signed = new TestUser(first.cookies());
    assert.equal((await api.get('/api/auth/me', signed)).status, 200);

    const again = await api.get(`/api/auth/enter?ticket=${ticket}`);
    assert.equal(again.status, 302);
    assert.match(again.location ?? '', /^\/login\?error=/);
    assert.equal(again.cookies().moida_session, undefined);
  });

  test('이미 로그인한 창은 입장권만 쓰고 새 로그인을 만들지 않는다', async () => {
    const ticket = await ticketOf(hubToken);
    const res = await api.get(`/api/auth/enter?ticket=${ticket}`, owner);
    assert.equal(res.status, 302);
    assert.equal(res.location, '/admin');
    assert.equal(res.cookies().moida_session, undefined);
  });

  test('모르는 입장권 · 바깥 주소로 돌려보내기는 로그인 화면으로', async () => {
    const wrong = await api.get('/api/auth/enter?ticket=nope');
    assert.match(wrong.location ?? '', /^\/login\?error=/);
    const ticket = await ticketOf(hubToken);
    const evil = await api.get(
      `/api/auth/enter?ticket=${ticket}&return=${encodeURIComponent('//evil.com')}`,
    );
    assert.match(evil.location ?? '', /^\/login\?error=/);
    assert.equal(evil.cookies().moida_session, undefined);
  });

  test('기기를 끊으면 그 입장권으로 연 로그인도 끝나고, 열어 둔 흘려보내기도 닫힌다', async () => {
    const name = `enter 끊기 ${run}`;
    const token = await api.connectDevice(owner, name, 'hub');
    const entered = await api.get(`/api/auth/enter?ticket=${await ticketOf(token)}`);
    const signed = new TestUser(entered.cookies());
    assert.equal((await api.get('/api/auth/me', signed)).status, 200);
    process.env.MOIDA_SOCKET_PING_MS = '100';
    try {
      const [mine, others] = await Promise.all(
        [signed, owner].map((who) =>
          fetch(`${api.baseUrl}/api/stream`, { headers: { cookie: who.header } }),
        ),
      );
      assert.deepEqual([mine?.status, others?.status], [200, 200]);
      const { devices } = (await api.get('/api/devices', owner)).json() as {
        devices: { id: string; name: string }[];
      };
      const device = devices.find((d) => d.name === name);
      const cut = await api.request('POST', `/api/devices/${device?.id}/revoke`, owner);
      assert.ok(cut.status < 300, cut.text);
      assert.equal((await api.get('/api/auth/me', signed)).status, 401);
      // 끝까지 읽힌다 = 서버가 닫았다. 관리자의 것은 그대로 열려 있다
      await Promise.race([
        mine?.text().catch(() => ''),
        new Promise((_, no) => setTimeout(() => no(new Error('닫히지 않았다')), 5000).unref()),
      ]);
      const reader = others?.body?.getReader();
      const ended = await Promise.race([
        (async () => {
          for (;;) if ((await reader?.read())?.done) return true;
        })(),
        new Promise((yes) => setTimeout(() => yes(false), 400)),
      ]);
      assert.equal(ended, false);
      await reader?.cancel();
    } finally {
      delete process.env.MOIDA_SOCKET_PING_MS;
    }
  });

  test('한 기기는 1분에 6장까지 (429)', async () => {
    const other = await api.connectDevice(owner, `enter 많이 ${run}`, 'hub');
    for (let i = 0; i < 6; i += 1) await ticketOf(other);
    const res = await api.request('POST', '/api/auth/enter-tickets', TestUser.visitor, undefined, {
      authorization: `Bearer ${other}`,
    });
    assert.equal(res.status, 429, res.text);
  });
});
