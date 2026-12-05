import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';
import { Database } from '../../platform';

// 회원 가입 · 로그인 (작업장 W1a, 예전 검색 S3, docs/작업장.md 12.1): 비밀번호 없이 메일 → 6자리 코드 → 가입이자 로그인.
// 처음이면 지금 약관 둘에 동의해야 하고(422 consent_required, 코드는 그대로 남는다), 쿠키 moida_member로 30일.
// 가입에 주인 승인은 없다 (W-D11). 회원은 권한이 없다: 관리 API에 닿지 않는다. 탈퇴하면 주소를 지우고 로그인을 끝낸다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
let db: Database;
const mark = randomUUID().slice(0, 6);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  site = await SearchSite.open(api, owner);
});
after(() => api.close());

describe('회원 가입', () => {
  test('처음: 동의 없이 확인하면 422 consent_required, 동의하면 가입 + 쿠키', async () => {
    const email = SearchSite.emailOf(`Join${mark}`);
    const code = await site.code(email.toUpperCase());
    const bare = await site.verify(email, code, null);
    assert.equal(bare.status, 422, bare.text);
    assert.equal(bare.json().reason, 'consent_required');
    const joined = ok(await site.verify(email, code, await site.agree()));
    assert.equal(joined.email, email, '주소는 소문자로');
    const reader = new TestUser((await site.verify(email, await site.code(email), null)).cookies());
    const me = ok(await api.get('/api/members/me', reader));
    assert.equal(me.email, email);
    assert.ok(me.joinedAt);
    // 검색의 내 정보는 같은 회원 쿠키로 (주소는 회원 주소록에서)
    const search = ok(await api.get('/api/search/me', reader));
    assert.equal(search.reader.email, email);
    assert.equal(typeof search.quota.freeLeft, 'number');
    assert.ok(search.quota.resetsAt);
  });

  test('낡은 약관 판에 동의하면 거절, 회원은 다시 동의하지 않는다', async () => {
    const email = SearchSite.emailOf(`Old${mark}`);
    const code = await site.code(email);
    const now = await site.agree();
    const stale = await site.verify(email, code, { terms: now.terms + 5, privacy: now.privacy });
    assert.equal(stale.status, 422, stale.text);
    assert.equal(stale.json().reason, 'consent_required');
  });

  test('틀린 코드 · 모양이 아닌 코드', async () => {
    const email = SearchSite.emailOf(`Wrong${mark}`);
    const code = await site.code(email);
    const wrong = code === '000000' ? '111111' : '000000';
    assert.ok([400, 422].includes((await site.verify(email, wrong, await site.agree())).status));
    assert.equal((await site.verify(email, '12ab', null)).status, 400);
  });

  test('코드 보내기는 가입 여부와 상관없이 늘 204 (주소가 있는지 알려 주지 않는다)', async () => {
    const res = await api.request(
      'POST',
      '/api/members/code',
      TestUser.visitor,
      { email: SearchSite.emailOf(`Ghost${mark}`) },
      { 'x-forwarded-for': SearchSite.nextPlace() },
    );
    assert.equal(res.status, 204);
  });

  test('다른 사이트에서 온 쓰기는 403', async () => {
    const res = await api.request(
      'POST',
      '/api/members/code',
      TestUser.visitor,
      { email: SearchSite.emailOf(`Cross${mark}`) },
      { 'sec-fetch-site': 'cross-site' },
    );
    assert.equal(res.status, 403);
    const other = await api.request(
      'POST',
      '/api/members/code',
      TestUser.visitor,
      { email: SearchSite.emailOf(`Cross${mark}`) },
      { origin: 'https://evil.example.com' },
    );
    assert.equal(other.status, 403);
  });

  test('방문자 · 회원은 관리 보기에 닿지 않고, 관리자는 수를 본다', async () => {
    const reader = await site.reader(`Admin${mark}`);
    assert.equal((await api.get('/api/members/me')).status, 401);
    assert.ok([401, 403].includes((await api.get('/api/members/admin', reader)).status));
    assert.ok([401, 403].includes((await api.get('/api/search/quota', reader)).status));
    const seen = ok(await api.get('/api/members/admin', owner));
    assert.ok(seen.total >= 1);
    assert.ok((seen.recent as Json[]).some((r) => r.email === SearchSite.emailOf(`Admin${mark}`)));
  });

  test('로그아웃하면 그 쿠키는 더 통하지 않는다', async () => {
    const reader = await site.reader(`Out${mark}`);
    ok(await api.get('/api/members/me', reader));
    assert.equal((await api.request('POST', '/api/members/logout', reader)).status, 204);
    assert.equal((await api.get('/api/members/me', reader)).status, 401);
  });

  test('탈퇴: 주소를 지우고 모든 로그인을 끝낸다. 같은 주소로 다시 가입할 수 있다', async () => {
    const name = `Leave${mark}`;
    const first = await site.reader(name);
    const second = await site.reader(name);
    assert.equal((await api.request('DELETE', '/api/members/me', first)).status, 204);
    assert.equal((await api.get('/api/members/me', second)).status, 401);
    const rows = await db.sql<Json[]>`
      SELECT email, email_key, left_at FROM account.members
      WHERE left_at IS NOT NULL AND created_at > now() - interval '1 minute'`;
    assert.ok(rows.every((r) => r.email === null && r.email_key === null));
    const again = await site.reader(name);
    ok(await api.get('/api/members/me', again));
  });
});
