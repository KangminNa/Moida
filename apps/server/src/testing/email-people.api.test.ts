import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Server as TcpServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { CommunitySite } from './community-site';

// 메일 알림 › 사람 탭 (2026-12-01, 원칙 7 · 8 그대로): 보는 사람별 (방문자 403 · 관리자),
//   사람마다 모아 보기 · 거르기, 더하기는 확인 메일(중복 409 · 모양 400), 주소 바꾸기는 새 주소가 확인할 때까지 옛 주소로 받기,
//   받는 것 끄기는 바로 · 켜기는 확인, 회원 줄은 끄기만(끊으면 코어의 동의도 꺼짐), 거두기 · 사람 지우기.
// 메일 서버는 TLS 없는 테스트용이라 보내기는 실패한다: 확인 메일은 잡힌 때(보낸 때)만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let smtp: TcpServer;
let ann: TestUser;
let listId = '';
const mark = randomUUID().slice(0, 8);
const slug = `ppl-${mark}`;
const a1 = `ppl-a-${mark}@mail.example`;
const a2 = `ppl-new-${mark}@mail.example`;
const b1 = `ppl-b-${mark}@mail.example`;
const c1 = `ppl-c-${mark}@mail.example`;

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
const P = '/api/p/email/people';
const post = (path: string, body: object = {}, as = owner) => api.request('POST', path, as, body);
/** 이 테스트의 사람들만 (같은 DB의 다른 테스트와 섞이지 않게) */
const people = async (query = '') => ok(await api.get(`${P}?q=${mark}${query}`, owner));
const person = async (address: string) =>
  ((await people()).people as Json[]).find((p) => p.address === address) as Json;
const rowsOf = (address: string) =>
  db()<{ id: string; status: string; move_to: string | null; move_token: string | null }[]>`
    SELECT id, status, move_to, move_token FROM email.subscribers WHERE address = ${address}`;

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
  ann = await site.member(`ann_ppl_${mark}`, `앤${mark}`);
  ok(await site.write(ann, 'POST', '/api/community/me/app-news', { on: true }));
  await drain();
  ok(await post('/api/p/email/lists', { name: `운영 ${mark}` }));
  const [list] = await db()<{ id: string }[]>`
    SELECT id FROM email.lists WHERE name = ${`운영 ${mark}`}`;
  listId = list?.id ?? '';
  ok(
    await api.request('POST', '/api/p/email/subscribe', TestUser.visitor, {
      address: a1,
      agree: true,
      apps: [slug],
    }),
  );
  await db()`
    UPDATE email.subscribers SET status = 'active', confirmed_at = now() WHERE address = ${a1}`;
});
after(async () => {
  await api.request('POST', '/api/plugins/email/disable', owner);
  await db()`DELETE FROM platform.plugin_settings WHERE plugin = 'email'`;
  await api.close();
  smtp.close();
});

describe('메일 알림 › 사람 탭 (email, 2026-12-01)', () => {
  test('방문자는 403: 목록 · 더하기 · 주소 바꾸기 · 끊기 · 지우기', async () => {
    const v = TestUser.visitor;
    const id = randomUUID();
    assert.equal((await api.get(P, v)).status, 403);
    for (const path of [
      `${P}/add`,
      `${P}/move`,
      `${P}/move/cancel`,
      `${P}/remove`,
      `${P}/rows/${id}`,
      `${P}/rows/${id}/remove`,
      `${P}/rows/${id}/resend`,
      `${P}/rows/${id}/withdraw`,
      `${P}/members/${id}/notify-off`,
    ])
      assert.equal((await post(path, {}, v)).status, 403, path);
  });

  test('관리자: 구독자 · 회원을 사람마다 한 줄로 (받는 곳 줄 · 상태), 거르기 · 쪽', async () => {
    const all = await people();
    const a = await person(a1);
    assert.equal(a.kind, 'subscriber');
    assert.equal(a.state, 'active');
    assert.equal(a.lines.length, 1);
    assert.equal(a.lines[0].target, `app:${site.appId}`);
    const member = (all.people as Json[]).find((p) => p.kind === 'member') as Json;
    assert.equal(member.name, `앤${mark}`);
    assert.equal(member.lines[0].member, true);
    assert.equal((await people('&kind=member')).total, 1);
    assert.equal((await people(`&target=app:${site.appId}`)).total, 2);
    assert.equal((await people(`&target=list:${listId}`)).total, 0);
    assert.equal((await api.get(`${P}?state=nope`, owner)).status, 400);
    assert.equal((await api.get(`${P}?target=x`, owner)).status, 400);
  });

  test('더하기: 앱 · 목록마다 확인을 기다린다, 같은 곳에 있는 주소는 409, 모양이 아니면 400', async () => {
    const targets = [
      { kind: 'app', id: site.appId, posts: true, news: false },
      { kind: 'list', id: listId },
    ];
    ok(await post(`${P}/add`, { address: b1, name: '비', targets }));
    const b = await person(b1);
    assert.equal(b.state, 'pending');
    assert.equal(b.name, '비');
    assert.deepEqual((b.lines as Json[]).map((l) => [l.type, l.confirmed]).sort(), [
      ['app', false],
      ['list', false],
    ]);
    assert.equal((b.lines as Json[]).find((l) => l.type === 'app')?.news, false);
    assert.equal((await post(`${P}/add`, { address: b1, targets })).status, 409);
    assert.equal((await post(`${P}/add`, { address: 'nope', targets })).status, 400);
    assert.equal((await post(`${P}/add`, { address: c1, targets: [] })).status, 400);
    const none = await post(`${P}/add`, {
      address: c1,
      targets: [{ kind: 'list', id: randomUUID() }],
    });
    assert.equal(none.status, 404);
    // 확인 메일은 에이전트가 보낸다 (잡힌 때를 적는다)
    await deliver();
    const [sent] = await db()<{ at: Date | null }[]>`
      SELECT confirm_sent_at AS at FROM email.subscribers WHERE address = ${b1} LIMIT 1`;
    assert.ok(sent?.at, '확인 메일을 잡았다');
  });

  test('주소 바꾸기: 새 주소가 확인할 때까지 옛 주소로 받고, 확인하면 바뀐다', async () => {
    assert.equal((await post(`${P}/move`, { address: a1, to: a1 })).status, 400);
    assert.equal((await post(`${P}/move`, { address: a1, to: 'x' })).status, 400);
    assert.equal((await post(`${P}/move`, { address: b1, to: a1 })).status, 409, '이미 그 앱에');
    ok(await post(`${P}/move`, { address: a1, to: a2 }));
    const a = await person(a1);
    assert.equal(a.moving.to, a2);
    assert.equal(a.state, 'active', '옛 주소로 계속 받는다');
    assert.equal(a.waiting, true);
    const [row] = await rowsOf(a1);
    assert.ok(row?.move_token);
    await deliver();
    const [sent] = await db()<{ at: Date | null }[]>`
      SELECT move_sent_at AS at FROM email.subscribers WHERE id = ${row.id}`;
    assert.ok(sent?.at, '새 주소로 확인 메일을 잡았다');
    ok(await api.request('POST', `/api/p/email/confirm/${row.move_token}`, TestUser.visitor));
    assert.equal((await rowsOf(a1)).length, 0);
    const [moved] = await rowsOf(a2);
    assert.equal(moved?.status, 'active');
    assert.equal(moved?.move_to, null);
    // 거두기: 요청만 지우고 주소는 그대로
    ok(await post(`${P}/move`, { address: a2, to: a1 }));
    ok(await post(`${P}/move/cancel`, { address: a2 }));
    assert.equal((await person(a2)).moving, null);
  });

  test('받는 것: 끄기는 바로, 켜기는 확인 메일 · 다시 보내기는 한 시간에 한 번 · 거두기', async () => {
    const line = (await person(a2)).lines[0] as Json;
    ok(await post(`${P}/rows/${line.id}`, { posts: false }));
    ok(await post(`${P}/rows/${line.id}`, { posts: true }));
    const after = (await person(a2)).lines[0] as Json;
    assert.equal(after.posts, false, '켜기는 본인이 확인해야');
    assert.deepEqual(after.asked, ['posts']);
    await deliver();
    const again = await post(`${P}/rows/${line.id}/resend`);
    assert.equal(again.status, 422, '방금 보냈다');
    ok(await post(`${P}/rows/${line.id}/withdraw`));
    assert.deepEqual(((await person(a2)).lines[0] as Json).asked, []);
    // 확인 전 신청을 거두면 줄을 지운다
    const pendingList = ((await person(b1)).lines as Json[]).find((l) => l.type === 'list') as Json;
    ok(await post(`${P}/rows/${pendingList.id}/withdraw`));
    assert.equal(((await person(b1)).lines as Json[]).length, 1);
  });

  test('회원 줄은 끄기만, 끊으면 코어가 회원의 앱 소식 받기도 끈다', async () => {
    const member = ((await people('&kind=member')).people as Json[])[0] as Json;
    const line = member.lines[0] as Json;
    assert.equal((await post(`${P}/rows/${line.id}`, { news: true })).status, 422);
    ok(await post(`${P}/rows/${line.id}`, { posts: false }));
    ok(await post(`${P}/rows/${line.id}/remove`));
    await drain();
    const me = ok(await site.at('/api/community/me', { as: ann })).member as Json;
    assert.equal(me.appNewsMail, false);
    assert.equal((await people('&kind=member')).total, 0);
  });

  test('사람 지우기: 그 주소의 받는 곳을 모두 끊는다', async () => {
    ok(await post(`${P}/remove`, { address: b1 }));
    assert.equal((await rowsOf(b1)).length, 0);
    assert.equal((await post(`${P}/remove`, { address: c1 })).status, 404);
    assert.equal((await post(`${P}/remove`, {})).status, 400);
  });
});
