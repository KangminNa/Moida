import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';

// 회원 약관 · 개인정보처리방침 (Moida 3 S3, docs/작업장.md 12.1): 판을 추가만 하고 지금 판은 마지막 것.
// 누구나 읽고(기본 도메인), 관리자만 쓴다. 둘 다 있어야 가입을 받는다(open)

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(() => api.close());

describe('검색 약관', () => {
  test('방문자: 지금 판 둘과 open', async () => {
    const now = (await api.get('/api/members/terms')).json();
    assert.equal(now.open, true);
    assert.equal((now.terms as { kind: string }).kind, 'terms');
    assert.equal((now.privacy as { kind: string }).kind, 'privacy');
  });

  test('관리자가 새 판을 쓰면 판이 하나 오르고 지금 판이 된다', async () => {
    const before = await site.agree();
    const body = `새 약관 ${randomUUID()}`;
    const added = (await site.addTerm('terms', body)).json();
    assert.equal(added.version, before.terms + 1);
    const now = (await api.get('/api/members/terms')).json();
    assert.equal((now.terms as { body: string }).body, body);
  });

  test('방문자는 쓰지 못하고, 모양이 틀리면 400', async () => {
    const visitor = await api.request('POST', '/api/members/terms', TestUser.visitor, {
      requestId: randomUUID(),
      kind: 'terms',
      body: '몰래',
    });
    assert.ok([401, 403].includes(visitor.status));
    const bad = await api.request('POST', '/api/members/terms', owner, {
      requestId: randomUUID(),
      kind: 'rules',
      body: '없는 종류',
    });
    assert.ok([400, 422].includes(bad.status), bad.text);
  });

  test('같은 requestId는 한 번만 쓴다', async () => {
    const requestId = randomUUID();
    const send = () =>
      api.request('POST', '/api/members/terms', owner, {
        requestId,
        kind: 'privacy',
        body: '한 번',
      });
    const first = (await send()).json();
    const again = (await send()).json();
    assert.equal(again.version, first.version);
  });
});
