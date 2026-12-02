import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Server as TcpServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { CommunitySite } from './community-site';

// 앱 관리 › 구독자 탭 (2026-12-01, 원칙 7 · 8 그대로): 보는 사람별 (방문자 403 · 관리자 · 에이전트는 수만),
//   받는 것 끄기는 바로 · 켜기는 그 사람이 확인해야, 삭제(구독자는 줄 · 주소, 회원은 메일 받기만 끔),
//   직접 보내기는 고른 사람에게만 · 해지한 사람은 빠진다, 새 글 소식 · 앱 소식은 사람마다의 받는 것을 따른다.
// 메일 서버는 TLS 없는 테스트용이라 보내기는 실패한다: 대기열과 보내려 한 수만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let smtp: TcpServer;
let ann: TestUser;
let bob: TestUser;
const mark = randomUUID().slice(0, 8);
const slug = `subs-${mark}`;
const visitorA = `visit-a-${mark}@mail.example`;
const visitorB = `visit-b-${mark}@mail.example`;

const ok = (res: ApiResult, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};
const db = () => api.service(Database).sql;
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};
const deliver = async () => {
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry.jobs().find((j) => j.plugin === 'email');
  assert.ok(job);
  await api.service(OutboxWorker).runJob(job);
};
const base = () => `/api/p/email/apps/${site.appId}`;
const people = async (query = '', as = owner) => ok(await api.get(`${base()}/people${query}`, as));
const person = async (address: string) =>
  ((await people()).people as Json[]).find((p) => p.address === address) as Json;
const tokenOf = async (address: string) =>
  (
    await db()<{ token: string }[]>`
      SELECT token FROM email.subscribers WHERE address = ${address} AND app_id = ${site.appId}
      ORDER BY member_id NULLS FIRST LIMIT 1`
  )[0]?.token ?? '';

async function subscribe(address: string): Promise<void> {
  ok(
    await api.request('POST', '/api/p/email/subscribe', TestUser.visitor, {
      address,
      agree: true,
      apps: [slug],
    }),
  );
}

before(async () => {
  smtp = createTcp((socket) => {
    socket.write('220 fake.smtp ready\r\n');
    socket.on('data', () => {});
    socket.on('error', () => {});
  });
  await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  api = await ApiClient.start();
  owner = await api.signIn();
  ok(await api.request('POST', '/api/plugins/email/enable', owner));
  ok(
    await api.request('PUT', '/api/plugins/email/settings', owner, {
      values: {
        host: '127.0.0.1',
        port: String((smtp.address() as AddressInfo).port),
        user: 'me@gmail.example',
        password: 'abcd efgh ijkl mnop',
        siteUrl: 'https://moida.example',
        subscriptions: 'true',
      },
    }),
  );
  site = await CommunitySite.openPage(api, owner, slug, { members: true });
  await site.deploy(owner, { members: true, modules: { email: {} } }, 201);
  ann = await site.member(`ann_subs_${mark}`, '앤구독');
  bob = await site.member(`bob_subs_${mark}`, '밥구독');
  // 앤은 앱 소식 받기, 밥은 회원 알림만
  ok(await site.write(ann, 'POST', '/api/community/me/app-news', { on: true }));
  ok(await site.write(bob, 'POST', '/api/community/me/notify', { on: true }));
  await drain();
  await subscribe(visitorA);
  await subscribe(visitorB);
  await db()`
    UPDATE email.subscribers SET status = 'active', confirmed_at = now()
    WHERE app_id = ${site.appId} AND address = ${visitorA}`;
});
after(async () => {
  await db()`
    DELETE FROM email.deliveries WHERE send_id IN (SELECT id FROM email.sends WHERE app_id = ${site.appId})`;
  await db()`UPDATE email.sends SET status = 'cancelled' WHERE app_id = ${site.appId} AND status <> 'done'`;
  await api.request('POST', '/api/plugins/email/disable', owner);
  await db()`DELETE FROM platform.plugin_settings WHERE plugin = 'email'`;
  await api.close();
  smtp.close();
});

describe('앱 구독자 탭 (email, 2026-12-01)', () => {
  test('방문자는 403: 목록 · 바꾸기 · 삭제 · 보내기', async () => {
    const id = randomUUID();
    const v = TestUser.visitor;
    assert.equal((await api.get(`${base()}/people`, v)).status, 403);
    assert.equal((await api.get(`${base()}/people/${id}/mails`, v)).status, 403);
    assert.equal(
      (await api.request('POST', `${base()}/people/${id}`, v, { posts: false })).status,
      403,
    );
    assert.equal((await api.request('POST', `${base()}/people/${id}/remove`, v)).status, 403);
    assert.equal(
      (await api.request('POST', `${base()}/direct/count`, v, { ids: [id] })).status,
      403,
    );
    const send = await api.request('POST', `${base()}/direct`, v, {
      request_id: 'x',
      subject: '제목',
      body: '본문',
      ids: [id],
    });
    assert.equal(send.status, 403);
  });

  test('관리자: 구독자 · 회원을 한 목록으로 (이름 · 종류 · 받는 것 · 상태), 거르기 · 찾기 · 수', async () => {
    const all = await people();
    assert.equal(all.total, 4);
    assert.deepEqual(all.counts, { all: 4, active: 3, pending: 1, off: 0 });
    const a = await person(visitorA);
    assert.equal(a.kind, 'subscriber');
    assert.equal(a.state, 'active');
    assert.deepEqual(a.gets, { posts: true, news: true, notify: false });
    const annRow = (all.people as Json[]).find((p) => p.name === '앤구독');
    assert.equal(annRow?.kind, 'member');
    assert.equal(annRow?.gets.news, true);
    const bobRow = (all.people as Json[]).find((p) => p.name === '밥구독');
    assert.deepEqual(bobRow?.gets, { posts: false, news: false, notify: true });
    assert.equal(bobRow?.address, null, '회원 알림만 켠 회원의 주소는 이 표에 없다');
    assert.equal((await people('?kind=member')).total, 2);
    assert.equal((await people('?state=pending')).total, 1);
    assert.equal((await people('?gets=notify')).total, 1);
    assert.equal((await people(`?q=${encodeURIComponent('앤구')}`)).total, 1);
    assert.equal((await people(`?q=visit-a-${mark}`)).total, 1);
    assert.equal((await api.get(`${base()}/people?state=nope`, owner)).status, 400);
  });

  test('에이전트는 수만 본다 (mail_audience는 주소 없이 수), 구독자 탭은 관리자 REST만', async () => {
    const [n] = await db()<{ subscribers: number; members: number }[]>`
      SELECT count(*) FILTER (WHERE member_id IS NULL)::int AS subscribers,
             count(*) FILTER (WHERE member_id IS NOT NULL)::int AS members
      FROM email.subscribers WHERE app_id = ${site.appId} AND status = 'active' AND gets_news`;
    assert.deepEqual(n, { subscribers: 1, members: 1 });
    const manifest = ok(await api.get('/api/plugins', owner));
    const email = (manifest.plugins as Json[]).find((p) => p.name === 'email');
    assert.equal(JSON.stringify(email).includes('mail_people'), false, '사람을 고르는 도구는 없다');
  });

  test('끄기는 바로, 켜기는 확인 메일 → 그 사람이 골라야 켜진다', async () => {
    const a = await person(visitorA);
    const off = ok(await api.request('POST', `${base()}/people/${a.id}`, owner, { news: false }));
    assert.equal(off.gets.news, false);
    const on = ok(await api.request('POST', `${base()}/people/${a.id}`, owner, { news: true }));
    assert.equal(on.gets.news, false, '확인 전에는 켜지지 않는다');
    assert.deepEqual(on.asked, ['news']);
    await deliver();
    const [sent] = await db()<{ ask_sent_at: Date | null }[]>`
      SELECT ask_sent_at FROM email.subscribers WHERE id = ${a.id}`;
    assert.ok(sent?.ask_sent_at, '에이전트가 확인 메일을 보냈다');
    // 그 사람이 메일의 링크(받는 것 바꾸기)에서 고른다
    const token = await tokenOf(visitorA);
    const prefs = ok(await api.get(`/api/p/email/prefs/${token}`, TestUser.visitor));
    assert.deepEqual((prefs.apps as Json[])[0]?.asked, ['news']);
    const saved = ok(
      await api.request('POST', `/api/p/email/prefs/${token}`, TestUser.visitor, {
        id: a.id,
        posts: true,
        news: true,
      }),
    );
    assert.equal((saved.apps as Json[])[0]?.news, true);
    assert.equal((await person(visitorA)).gets.news, true);
    assert.deepEqual((await person(visitorA)).asked, []);
    assert.equal((await api.get('/api/p/email/prefs/short', TestUser.visitor)).status, 404);
  });

  test('회원 알림은 관리자가 켜지 못하고 끄기만 (코어의 받기도 꺼진다)', async () => {
    const b = (await people('?gets=notify')).people[0] as Json;
    const on = await api.request('POST', `${base()}/people/${b.id}`, owner, { notify: true });
    assert.equal(on.status, 422, on.text);
    ok(await api.request('POST', `${base()}/people/${b.id}`, owner, { notify: false }));
    await drain();
    assert.equal((await people('?gets=notify')).total, 0);
    const me = ok(await site.at('/api/community/me', { as: bob })).member as Json;
    assert.equal(me.notifyMail, false);
  });

  test('새 글 소식 · 앱 소식은 받는 것을 끈 사람에게 가지 않는다', async () => {
    const a = await person(visitorA);
    ok(await api.request('POST', `${base()}/people/${a.id}`, owner, { posts: false }));
    const [row] = await db()<{ id: string }[]>`
      INSERT INTO email.sends (space_id, app_id, app_name, post_id, title, link, status)
      SELECT space_id, app_id, app_name, ${randomUUID()}::uuid, '새 글', 'https://moida.example/x', 'ready'
      FROM email.subscribers WHERE app_id = ${site.appId} AND member_id IS NOT NULL LIMIT 1 RETURNING id`;
    const sendId = row?.id ?? '';
    ok(await api.request('POST', `/api/p/email/sends/${sendId}/start`, owner));
    const got = await db()<{ subscriber_id: string }[]>`
      SELECT subscriber_id FROM email.deliveries WHERE send_id = ${sendId}`;
    assert.equal(
      got.some((d) => d.subscriber_id === a.id),
      false,
      '새 글 소식을 끈 구독자는 빠진다',
    );
    assert.equal(got.length, 1, '앱 소식을 켠 회원(새 글 소식도 켜짐)만');
  });

  test('직접 보내기: 고른 사람에게만, 확인 대기 · 해지한 사람은 빠지고, 받은 기록이 남는다', async () => {
    const a = await person(visitorA);
    const pending = await person(visitorB);
    const count = ok(
      await api.request('POST', `${base()}/direct/count`, owner, { ids: [a.id, pending.id] }),
    );
    assert.deepEqual(count, { picked: 2, receivers: 1, skipped: 1 });
    const body = { request_id: 'd1', subject: '안내', body: '**공지**', ids: [a.id, pending.id] };
    const sent = ok(await api.request('POST', `${base()}/direct`, owner, body));
    assert.equal(sent.total, 1);
    const again = ok(await api.request('POST', `${base()}/direct`, owner, body));
    assert.equal(again.sendId, sent.sendId, '같은 request_id는 한 통');
    const queued = await db()<{ subscriber_id: string }[]>`
      SELECT subscriber_id FROM email.deliveries WHERE send_id = ${sent.sendId}`;
    assert.deepEqual(
      queued.map((q) => q.subscriber_id),
      [a.id],
    );
    const mails = ok(await api.get(`${base()}/people/${a.id}/mails`, owner));
    assert.equal((mails.mails as Json[])[0]?.kind, 'direct');
    // 거른 결과 전체: 받는 것을 모두 끈 사람(해지)은 빠진다
    ok(await api.request('POST', `${base()}/people/${a.id}`, owner, { posts: false, news: false }));
    assert.equal((await person(visitorA)).state, 'off');
    const filtered = ok(
      await api.request('POST', `${base()}/direct/count`, owner, {
        filter: { kind: 'subscriber' },
      }),
    );
    assert.deepEqual(filtered, { picked: 2, receivers: 0, skipped: 2 });
    const none = await api.request('POST', `${base()}/direct`, owner, {
      request_id: 'd2',
      subject: '안내',
      body: '본문',
      filter: { kind: 'subscriber' },
    });
    assert.equal(none.status, 422, none.text);
  });

  test('삭제: 구독자는 줄 · 주소를 지우고, 회원은 지우지 않고 메일 받기만 끈다', async () => {
    const pending = await person(visitorB);
    ok(await api.request('POST', `${base()}/people/${pending.id}/remove`, owner));
    const [left] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.subscribers WHERE address = ${visitorB}`;
    assert.equal(left?.n, 0, '주소까지 지웠다');
    const annRow = ((await people('?kind=member')).people as Json[]).find(
      (p) => p.name === '앤구독',
    ) as Json;
    ok(await api.request('POST', `${base()}/people/${annRow.id}/remove`, owner));
    await drain();
    const me = ok(await site.at('/api/community/me', { as: ann })).member as Json;
    assert.equal(me.appNewsMail, false, '회원의 앱 소식 받기가 꺼졌다');
    assert.ok(me.nickname ?? me.id, '회원은 그대로다');
    assert.equal(
      ((await people()).people as Json[]).some((p) => p.name === '앤구독'),
      false,
    );
    const missing = await api.request('POST', `${base()}/people/${randomUUID()}/remove`, owner);
    assert.equal(missing.status, 404);
  });
});
