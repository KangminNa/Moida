import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';
import { MemberRoutes } from '../guard/member-routes.policy';

// 팀원 (O5a 2026-12-23, docs/팀.md): 초대 링크는 7일 · 한 번, 첫 초대는 확인을 받는다. 팀원은 정한 길에서만 팀원이고
// 나머지에서는 방문자와 같다. 내보내면 로그인 · 기기 · 이어진 연결이 바로 끝난다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, who: TestUser, body: Json = {}) => api.request('POST', path, who, body);
const invite = async (): Promise<Json> =>
  ok(await post('/api/members/invites', owner, { confirmed: true }), 201);
const person = (email = `p-${randomUUID()}@example.com`): Json => ({
  email,
  password: ApiClient.OWNER_PASSWORD,
  displayName: '민지',
});

before(async () => {
  // 이어진 연결도 곧 다시 보게 (기본 20초)
  process.env.MOIDA_SOCKET_PING_MS ??= '200';
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
});
after(async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
  await api.close();
});

describe('초대 (api/members/invites, api/join/:token)', () => {
  test('첫 초대는 확인을 받아야 한다 (422 confirm_open)', async () => {
    await api.service(Database).sql`DELETE FROM account.invites`;
    assert.equal(ok(await api.get('/api/members/invites', owner)).first, true);
    const asked = await post('/api/members/invites', owner);
    assert.deepEqual([asked.status, asked.json().reason], [422, 'confirm_open'], asked.text);
    await invite();
    ok(await post('/api/members/invites', owner), 201);
    const list = ok(await api.get('/api/members/invites', owner));
    assert.deepEqual([list.first, list.invites.length], [false, 2]);
    assert.ok(!JSON.stringify(list).includes('token'), '링크는 만든 순간에만');
  });

  test('방문자 · 팀원은 초대하거나 내보내지 못한다', async () => {
    const { user, id } = await api.joinMember(owner, '초대 못 함');
    for (const who of [TestUser.visitor, user]) {
      assert.equal((await post('/api/members/invites', who, { confirmed: true })).status, 403);
      assert.equal((await api.get('/api/members/invites', who)).status, 403);
      assert.equal((await post(`/api/members/${id}/remove`, who)).status, 403);
    }
    assert.equal((await api.get('/api/members', TestUser.visitor)).status, 403);
  });

  test('링크를 열면 팀 이름이 보이고, 가입하면 바로 로그인된다. 두 번째는 410', async () => {
    const { token, expiresAt } = await invite();
    const days = (Date.parse(expiresAt) - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days <= 7);
    const seen = ok(await api.get(`/api/join/${token}`));
    assert.deepEqual(Object.keys(seen).sort(), ['expiresAt', 'inviter', 'team']);
    assert.equal((await api.get(`/api/join/${token}`, owner)).json().reason, 'logged_in');

    const weak = await post(`/api/join/${token}`, TestUser.visitor, { ...person(), password: 'a' });
    assert.ok(weak.status >= 400 && weak.status < 500, weak.text);
    const taken = await post(`/api/join/${token}`, TestUser.visitor, person(ApiClient.OWNER_LOGIN));
    assert.deepEqual([taken.status, taken.json().reason], [409, 'login_taken'], taken.text);

    const joined = await post(`/api/join/${token}`, TestUser.visitor, person());
    ok(joined, 201);
    const user = new TestUser(joined.cookies());
    const me = ok(await api.get('/api/members', user)).members.find((m: Json) => m.me);
    assert.deepEqual([me.name, me.role, me.login], ['민지', 'member', null]);
    for (const again of [
      await api.get(`/api/join/${token}`),
      await post(`/api/join/${token}`, TestUser.visitor, person()),
    ])
      assert.deepEqual([again.status, again.json().reason], [410, 'used'], again.text);
  });

  test('한 링크를 동시에 눌러도 한 사람만 들어온다', async () => {
    const { token } = await invite();
    const both = await Promise.all(
      [0, 1].map(() => post(`/api/join/${token}`, TestUser.visitor, person())),
    );
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 410]);
  });

  test('취소 · 기한이 지난 링크는 410, 없는 링크는 404', async () => {
    const gone = await invite();
    ok(await post(`/api/members/invites/${gone.id}/cancel`, owner));
    assert.equal((await api.get(`/api/join/${gone.token}`)).json().reason, 'cancelled');
    const old = await invite();
    await api.service(Database).sql`
      UPDATE account.invites SET expires_at = now() - interval '1 minute',
        created_at = now() - interval '8 days' WHERE id = ${old.id}`;
    assert.equal((await api.get(`/api/join/${old.token}`)).json().reason, 'expired');
    assert.equal((await api.get('/api/join/no-such-link')).status, 404);
  });
});

describe('팀원의 로그인이 닿는 곳', () => {
  const id = '01a1a000-0000-7000-8000-000000000000';
  /** 팀원에게 연 길인가 (MemberRoutes) */
  const opened = (route: string): boolean => {
    const [method = '', path = ''] = route.split(' ');
    return MemberRoutes.open(method, path.replace(/:\w+/g, id));
  };
  const statusOf = async (route: string, cookie: string): Promise<number> => {
    const [method = '', path = ''] = route.split(' ');
    const res = await fetch(`${api.baseUrl}${path.replace(/:\w+/g, id).replace(/\*\w*/, 'x')}`, {
      method,
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : '{}',
      signal: AbortSignal.timeout(4000),
    });
    await res.body?.cancel();
    return res.status;
  };

  /** 두 테스트가 한 사람을 함께 쓴다: 가입은 1분에 10번이라 이 파일이 넘지 않게 */
  let user: TestUser;
  before(async () => {
    user = (await api.joinMember(owner, '길 보기')).user;
  });

  test('연 길(GET)은 안쪽에서도 팀원을 막지 않는다', async () => {
    const reads = api.routes().filter((route) => route.startsWith('GET /api/') && opened(route));
    assert.ok(reads.includes('GET /api/stream') && reads.length > 20, `${reads.length}개`);
    const refused: string[] = [];
    for (const route of reads) {
      const status = await statusOf(route, user.header);
      if (status === 401 || status === 403) refused.push(`${route}: ${status}`);
    }
    assert.deepEqual(refused, []);
  });

  test('정한 길이 아니면 방문자와 똑같다 (모든 REST 경로)', async () => {
    const closed = api.routes().filter((r) => r.split(' ')[1]?.startsWith('/api/') && !opened(r));
    assert.ok(closed.length > 100, `${closed.length}개`);
    const wrong: string[] = [];
    // 시도 제한이 있는 로그인 · 설치 길은 부른 수만큼 답이 달라진다
    const steady = closed.filter(
      (r) => /^(GET|POST|PUT|PATCH|DELETE) /.test(r) && !/\/api\/(auth|install|devices)\//.test(r),
    );
    for (const route of steady) {
      const as = await statusOf(route, user.header);
      const visitor = await statusOf(route, '');
      if (as !== visitor || (as < 300 && !route.startsWith('GET')))
        wrong.push(`${route}: 팀원 ${as} · 방문자 ${visitor}`);
    }
    assert.deepEqual(wrong, []);
  });

  test('관리하는 기기 모양은 연결을 승인하지 못하고, 자기 앱은 연결한다', async () => {
    const { user } = await api.joinMember(owner, '연결');
    await assert.rejects(api.connectDevice(user, '맡기기 도구'), /admin_only|관리자만/);
    await assert.rejects(api.connectDevice(user, '맡기기 도구', undefined, 'all'), /관리자만/);
    assert.ok(await TestHub.device(api, user, '민지 노트북'));
  });
});

describe('내보내기 (api/members/:id/remove)', () => {
  test('로그인 · 기기 · 이어진 연결이 바로 끝나고, 이름은 목록에 남는다', async () => {
    const { user, id } = await api.joinMember(owner, '나갈 사람');
    const token = await TestHub.device(api, user, '나갈 노트북');
    const hub = await TestHub.ready(api, token, { name: '나갈 노트북' });
    ok(await post(`/api/members/${id}/remove`, owner));

    assert.equal((await api.get('/api/members', user)).status, 403);
    const tools = await api.mcp(token, 'tools/list');
    assert.equal(tools.status, 401, tools.text);
    for (let i = 0; i < 60 && hub.closeCode === null; i++)
      await new Promise((r) => setTimeout(r, 50));
    assert.equal(hub.closeCode, 4003);
    await assert.rejects(TestHub.connect(api, token));

    const left = ok(await api.get('/api/members', owner)).members.find((m: Json) => m.id === id);
    assert.equal(left.name, '나갈 사람');
    assert.ok(left.endedAt);
    assert.equal((await post(`/api/members/${id}/remove`, owner)).status, 404, '두 번째는 없다');

    // 기기를 끊는 것은 이벤트로. 두 번 불려도 하나
    const worker = api.service(OutboxWorker);
    for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    const [device] = await api.service(Database).sql`
      SELECT count(*) FILTER (WHERE revoked_at IS NULL) AS live FROM account.devices
      WHERE user_id = ${id}`;
    assert.equal(Number(device?.live), 0);
  });

  test('관리자는 내보낼 수 없다 (409)', async () => {
    const { members } = ok(await api.get('/api/members', owner));
    const me = members.find((m: Json) => m.me);
    assert.equal(me.login, ApiClient.OWNER_LOGIN);
    assert.equal((await post(`/api/members/${me.id}/remove`, owner)).status, 409);
  });
});
