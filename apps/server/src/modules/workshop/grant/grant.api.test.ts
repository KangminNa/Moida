import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { MemberSite } from '../../../testing/member-site';

// 참여 (docs/작업장.md 12.3 · 12.4): 승인은 참여할 때만.
//   주인의 초대 → 회원이 받으면 바로 active (초대가 승인). 초대한 주소의 회원만 받는다
//   참여 링크로 청함 → requested, 주인이 승인하면 active · 거절하면 declined
// 살아 있는 참여는 (회원, 대상)마다 하나 (409 already_joined)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;
const mark = randomUUID().slice(0, 6);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(kind = 'design'): Promise<Json> {
  return ok(
    await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind,
      name: `참여 ${mark}`,
    }),
    201,
  );
}

async function invite(roomId: string, email: string, role = 'edit'): Promise<Json> {
  return ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email,
      role,
    }),
    201,
  );
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
});
after(() => api.close());

describe('작업 참여', () => {
  test('초대: 링크 · 메일, 초대한 주소의 회원이 받으면 active, 한 번만', async () => {
    const r = await room();
    const name = `Inv${mark}`;
    const email = MemberSite.emailOf(name);
    const sent = await invite(r.id, email.toUpperCase());
    assert.equal(sent.grant.state, 'invited');
    assert.equal(sent.grant.email, email);
    assert.equal(sent.mailed, true);
    assert.ok(String(sent.link).includes('/w/invite?t='));
    const dup = await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId: r.id,
      email,
      role: 'view',
    });
    assert.equal(dup.status, 409, dup.text);
    assert.equal(dup.json().reason, 'already_invited');

    const stranger = await site.reader(`Other${mark}`);
    const wrong = await api.request('POST', '/api/w/invites/accept', stranger, {
      token: tokenOf(sent.link),
    });
    assert.equal(wrong.status, 404, '다른 주소의 회원은 받지 못한다');

    const member = await site.reader(name);
    const joined = ok(
      await api.request('POST', '/api/w/invites/accept', member, { token: tokenOf(sent.link) }),
    );
    assert.equal(joined.state, 'active');
    assert.equal(joined.roomId, r.id);
    const again = await api.request('POST', '/api/w/invites/accept', member, {
      token: tokenOf(sent.link),
    });
    assert.equal(again.status, 404, '한 번 쓴 초대');
    const mine = ok(await api.get('/api/w/rooms', member));
    assert.deepEqual(
      (mine.items as Json[]).map((i) => [i.room.id, i.role]),
      [[r.id, 'edit']],
    );
    const detail = ok(await api.get(`/api/rooms/${r.id}`, owner));
    const line = (detail.grants as Json[]).find((g) => g.id === sent.grant.id) ?? {};
    assert.equal(line.state, 'active');
    assert.equal(line.email, email);
  });

  test('참여 링크: 청함 → 승인 전에는 못 보고, 승인하면 본다. 두 번 청하면 409', async () => {
    const r = await room('design');
    const link = ok(
      await api.request('POST', '/api/join-links', owner, { roomId: r.id, role: 'comment' }),
      201,
    );
    const member = await site.reader(`Link${mark}`);
    const asked = ok(
      await api.request('POST', '/api/w/join', member, { token: tokenOf(link.link) }),
    );
    assert.equal(asked.state, 'requested');
    assert.equal((await api.get(`/api/w/rooms/${r.id}`, member)).status, 404, '승인 전');
    const twice = await api.request('POST', '/api/w/join', member, { token: tokenOf(link.link) });
    assert.equal(twice.status, 409, twice.text);
    assert.equal(twice.json().reason, 'already_joined');

    const list = ok(await api.get(`/api/grants?room=${r.id}`, owner));
    const pending = (list.items as Json[]).find((g) => g.id === asked.grantId) ?? {};
    assert.equal(pending.state, 'requested');
    assert.equal(pending.email, MemberSite.emailOf(`Link${mark}`));
    // 승인 화면: 청한 참여만, 대상 없이 공간 전체. 대상 없이 state도 없으면 400
    const asking = ok(await api.get('/api/grants?state=requested', owner));
    assert.ok((asking.items as Json[]).some((g) => g.id === asked.grantId));
    assert.ok((asking.items as Json[]).every((g) => g.state === 'requested'));
    assert.equal((await api.get('/api/grants', owner)).status, 400);
    const approved = ok(
      await api.request('POST', `/api/grants/${asked.grantId}/approve`, owner, {
        version: pending.version,
      }),
    );
    assert.equal(approved.state, 'active');
    const after = ok(await api.get('/api/grants?state=requested', owner));
    assert.ok(!(after.items as Json[]).some((g) => g.id === asked.grantId), '정하면 빠진다');
    const twiceDecide = await api.request('POST', `/api/grants/${asked.grantId}/reject`, owner, {
      version: approved.version,
    });
    assert.equal(twiceDecide.status, 409);
    const seen = ok(await api.get(`/api/w/rooms/${r.id}`, member));
    assert.equal(seen.role, 'comment');
  });

  test('링크를 새로 열면 앞 링크는 꺼지고, 끈 링크로는 청하지 못한다', async () => {
    const r = await room();
    const first = ok(
      await api.request('POST', '/api/join-links', owner, { roomId: r.id, role: 'view' }),
      201,
    );
    const second = ok(
      await api.request('POST', '/api/join-links', owner, { roomId: r.id, role: 'view' }),
      201,
    );
    const member = await site.reader(`Off${mark}`);
    const old = await api.request('POST', '/api/w/join', member, { token: tokenOf(first.link) });
    assert.equal(old.status, 404);
    assert.equal((await api.request('DELETE', `/api/join-links/${second.id}`, owner)).status, 204);
    const closed = await api.request('POST', '/api/w/join', member, {
      token: tokenOf(second.link),
    });
    assert.equal(closed.status, 404);
  });

  test('권한 바꾸기 · 빼기: 빼면 회원은 더 보지 못한다', async () => {
    const r = await room();
    const name = `Out${mark}`;
    const sent = await invite(r.id, MemberSite.emailOf(name), 'view');
    const member = await site.reader(name);
    ok(await api.request('POST', '/api/w/invites/accept', member, { token: tokenOf(sent.link) }));
    const grant = ((ok(await api.get(`/api/grants?room=${r.id}`, owner)).items as Json[]).find(
      (g) => g.id === sent.grant.id,
    ) ?? {}) as Json;
    const changed = ok(
      await api.request('PATCH', `/api/grants/${grant.id}`, owner, {
        version: grant.version,
        role: 'edit',
      }),
    );
    assert.equal(changed.role, 'edit');
    assert.equal(ok(await api.get(`/api/w/rooms/${r.id}`, member)).role, 'edit');
    ok(
      await api.request('PATCH', `/api/grants/${grant.id}`, owner, {
        version: changed.version,
        remove: true,
      }),
    );
    assert.equal((await api.get(`/api/w/rooms/${r.id}`, member)).status, 404);
  });

  test('방문자 · 회원은 참여 관리에 닿지 않는다', async () => {
    const r = await room();
    const member = await site.reader(`Nope${mark}`);
    for (const who of [TestUser.visitor, member]) {
      const res = await api.request('POST', '/api/grants', who, {
        requestId: randomUUID(),
        roomId: r.id,
        email: 'x@example.com',
        role: 'view',
      });
      assert.ok([401, 403].includes(res.status), res.text);
      const link = await api.request('POST', '/api/join-links', who, {
        roomId: r.id,
        role: 'view',
      });
      assert.ok([401, 403].includes(link.status), link.text);
    }
  });
});
