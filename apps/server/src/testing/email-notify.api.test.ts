import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Server as TcpServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { CommunitySite } from './community-site';

// 회원 한 사람 알림 메일 (2026-11-29, 사용자 "추천대로" B안, 원칙 7의 예외):
// 앱 함수가 moida.module('email').notify({ member_id, subject, body })로 부른다. 관리자가 앱 관리 › 모듈에서 켠 앱만,
// 알림 메일 받기를 켠 그 앱의 회원에게만, 회원마다 하루 5개, 10분 안의 알림은 한 통. 메일마다 해지 링크.
// 함수 칸 대신 테스트용 칸이 받은 호출 토큰으로 서버의 api/fn/modules를 부른다 (app-function.api.test와 같은 방식).
// 운영의 메일 서버는 TLS로만 붙어 TLS 없는 테스트용 메일 서버에는 실패한다: 몇 통을 보내려 했는지(연결 수)만 본다
// (실제 MIME은 plugins/email/server/email.test.ts가 테스트용 SMTP로 본다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let other: CommunitySite;
let runner: Server;
let smtp: TcpServer;
let connections = 0;
let ann: TestUser;
let bob: TestUser;
let carl: TestUser;
const mark = randomUUID().slice(0, 8);

const MANIFEST = {
  members: true,
  functions: { mod: { call: 'member' }, ping: { call: 'member', as: 'app' } },
  modules: { email: {} },
};
const FILES = {
  'functions/mod.ts': "export default async () => 'mod';\n",
  'functions/ping.ts': "export default async () => 'ping';\n",
};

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
  // PluginRegistry는 팩토리로 만들어 생성자가 공개돼 있지 않다 (서비스 찾기의 타입만 맞춘다)
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry.jobs().find((j) => j.plugin === 'email');
  assert.ok(job, '반복 작업 deliver가 등록됐다');
  await api.service(OutboxWorker).runJob(job);
};

/** 함수 칸 대신: mod는 받은 호출 토큰으로 서버의 api/fn/modules를 부르고 그 답을 돌려준다 */
async function fakeRunner(body: Json): Promise<Json> {
  const { plugin, action, input } = (body.input ?? {}) as Json;
  const res = await fetch(`${api.baseUrl}/api/fn/modules/${plugin}/${action}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${String(body.token)}`, 'content-type': 'application/json' },
    body: JSON.stringify(input ?? {}),
  });
  const answer = { status: res.status, body: await res.json().catch(() => null) };
  return { result: 'ok', output: answer, error: null, log: '', ms: 2 };
}

/** 앱 함수에서 notify 한 번 (fn이 as: app이면 앱 권한으로 돈다) */
async function notify(as: TestUser, input: Json, fn = 'mod', on = site): Promise<Json> {
  return ok(
    await on.write(as, 'POST', `/api/community/fn/${fn}`, {
      plugin: 'email',
      action: 'notify',
      input,
    }),
  ).output as Json;
}

async function memberOf(as: TestUser, on = site): Promise<Json> {
  return ok(await on.at('/api/community/me', { as })).member as Json;
}

const switchApp = (on: boolean, as = owner, appId = site.appId) =>
  api.request('POST', `/api/p/email/apps/${appId}/notify`, as, { on });
const optIn = async (as: TestUser, on: boolean, where = site) => {
  const member = ok(await where.write(as, 'POST', '/api/community/me/notify', { on }));
  await drain();
  return member;
};
const note = (n: number) => ({ subject: `알림 ${n}`, body: `**${n}번째** 알림이에요` });

before(async () => {
  runner = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      void fakeRunner(JSON.parse(raw) as Json).then((answer) => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      });
    });
  });
  await new Promise<void>((r) => runner.listen(0, '127.0.0.1', () => r()));
  process.env.MOIDA_FUNCTIONS_URL = `http://127.0.0.1:${(runner.address() as AddressInfo).port}`;
  smtp = createTcp((socket) => {
    connections += 1;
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
      },
    }),
  );
  site = await CommunitySite.openPage(api, owner, `notify-${mark}`, { members: true });
  await site.deploy(owner, MANIFEST, 201, { files: FILES });
  other = await CommunitySite.openPage(api, owner, `notify2-${mark}`, { members: true });
  await other.deploy(owner, MANIFEST, 201, { files: FILES });
  ann = await site.member(`ann_notify_${mark}`, '앤알림');
  bob = await site.member(`bob_notify_${mark}`, '밥알림');
  carl = await other.member(`carl_notify_${mark}`, '칼알림');
});
after(async () => {
  // 같은 테스트 DB를 쓰는 다음 파일(email.api.test: 칸을 채우기 전의 답)이 보게 메일을 끄고 설정을 비운다
  // (필수 칸은 화면으로 비울 수 없어 테스트 DB에서 지운다)
  await api.request('POST', '/api/plugins/email/disable', owner);
  await db()`DELETE FROM platform.plugin_settings WHERE plugin = 'email'`;
  await api.close();
  runner.close();
  smtp.close();
});

describe('회원 한 사람 알림 메일 (email.notify, 2026-11-29)', () => {
  test('REST로는 없는 경로다 (방문자 · 관리자 모두): 앱 함수만 부른다', async () => {
    const body = { member_id: randomUUID(), subject: '제목', body: '본문' };
    for (const as of [TestUser.visitor, owner]) {
      const res = await api.request('POST', '/api/p/email/notify', as, body);
      assert.equal(res.status, 404, res.text);
    }
  });

  test('관리자가 켜기 전에는 422, 켜고 끄는 스위치는 관리자만 (방문자 · 회원은 못 바꾼다)', async () => {
    const annId = String((await memberOf(ann)).id);
    const off = await notify(ann, { member_id: annId, ...note(0) });
    assert.equal(off.status, 422, JSON.stringify(off.body));
    assert.match(String(off.body.message), /회원 알림 메일이 꺼져 있어요/);
    assert.equal((await switchApp(true, TestUser.visitor)).status, 403);
    assert.equal(ok(await switchApp(true)).on, true);
    const usage = ok(await api.get(`/api/p/email/apps/${site.appId}/usage`, owner));
    const sw = (usage.switches as Json[]).find((s) => s.key === 'notify') as Json;
    assert.equal(sw.on, true);
    assert.equal(sw.path, `apps/${site.appId}/notify`);
  });

  test('받기를 켜지 않은 회원 · 다른 앱의 회원은 보내지 않는다 (까닭만, 다른 앱 회원의 받기 여부는 드러나지 않는다)', async () => {
    const bobId = String((await memberOf(bob)).id);
    const skipped = await notify(ann, { member_id: bobId, ...note(0) });
    assert.equal(skipped.status, 200, JSON.stringify(skipped.body));
    assert.deepEqual(skipped.body, { queued: false, reason: 'off' });
    // 다른 앱의 회원이 그 앱에서 받기를 켰어도 이 앱의 함수로는 보내지 못한다
    ok(await switchApp(true, owner, other.appId));
    const carlMember = await optIn(carl, true, other);
    assert.equal(carlMember.notifyMail, true);
    const cross = await notify(ann, { member_id: String(carlMember.id), ...note(0) });
    assert.deepEqual(cross.body, { queued: false, reason: 'off' });
    const [n] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.notify_notes WHERE member_id = ${carlMember.id}`;
    assert.equal(n?.n, 0);
  });

  test('받기를 켜면 대기열에, 하루 5개까지 (as: app 함수도 같은 길)', async () => {
    const before = await memberOf(ann);
    assert.equal(before.notifyMail, false, '기본은 꺼짐');
    const member = await optIn(ann, true);
    assert.equal(member.notifyMail, true);
    const id = String(member.id);
    for (let i = 1; i <= 4; i++)
      assert.deepEqual((await notify(ann, { member_id: id, ...note(i) })).body, {
        queued: true,
        reason: null,
      });
    assert.deepEqual((await notify(ann, { member_id: id, ...note(5) }, 'ping')).body, {
      queued: true,
      reason: null,
    });
    assert.deepEqual((await notify(ann, { member_id: id, ...note(6) })).body, {
      queued: false,
      reason: 'daily_limit',
    });
    const bad = await notify(ann, { member_id: id, subject: 'x'.repeat(81), body: '본문' });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
  });

  test('10분이 지나야 묶어 보낸다: 다섯 알림이 메일 한 통 (연결 한 번), 사용량 notify 1', async () => {
    const id = String((await memberOf(ann)).id);
    const start = connections;
    await deliver();
    assert.equal(connections, start, '10분 안에는 보내지 않고 더 모은다');
    await db()`
      UPDATE email.notify_notes SET created_at = created_at - interval '11 minutes'
      WHERE member_id = ${id}`;
    const [used] = await db()<{ n: number }[]>`
      SELECT coalesce(sum(sent), 0)::int AS n FROM email.usage
      WHERE kind = 'notify' AND day = (now() AT TIME ZONE 'UTC')::date`;
    await deliver();
    assert.equal(connections, start + 1, '회원 한 사람에게 한 통');
    const rows = await db()<{ status: string; claimed_at: Date | null }[]>`
      SELECT status, claimed_at FROM email.notify_notes WHERE member_id = ${id}`;
    assert.equal(rows.length, 5);
    assert.ok(
      rows.every((r) => r.status === 'failed'),
      'TLS 없는 테스트용 메일 서버라 실패로 적는다',
    );
    assert.equal(new Set(rows.map((r) => r.claimed_at?.getTime())).size, 1, '한 번에 잡혔다');
    const [now] = await db()<{ n: number }[]>`
      SELECT coalesce(sum(sent), 0)::int AS n FROM email.usage
      WHERE kind = 'notify' AND day = (now() AT TIME ZONE 'UTC')::date`;
    assert.equal((now?.n ?? 0) - (used?.n ?? 0), 1);
  });

  test('메일의 해지 링크(방문자)로 끊으면 내 정보의 받기도 꺼지고, 그 뒤 알림은 가지 않는다', async () => {
    const id = String((await memberOf(ann)).id);
    const [row] = await db()<{ token: string }[]>`
      SELECT token FROM email.notify_members WHERE member_id = ${id}`;
    assert.ok(row);
    assert.equal(
      (await api.request('POST', '/api/p/email/notify-off/not-a-token', TestUser.visitor)).status,
      404,
    );
    const done = ok(
      await api.request('POST', `/api/p/email/notify-off/${row.token}`, TestUser.visitor),
    );
    assert.equal(done.done, true);
    await drain();
    assert.equal((await memberOf(ann)).notifyMail, false);
    const again = ok(
      await api.request('POST', `/api/p/email/notify-off/${row.token}`, TestUser.visitor),
    );
    assert.equal(again.done, false, '두 번 눌러도 같다');
    await db()`DELETE FROM email.notify_notes WHERE member_id = ${id}`;
    assert.deepEqual((await notify(ann, { member_id: id, ...note(7) })).body, {
      queued: false,
      reason: 'off',
    });
  });

  test('관리자가 끄면 보내지 않은 알림도 빠진다 (회원의 받기 설정은 남는다)', async () => {
    const member = await optIn(ann, true);
    const id = String(member.id);
    assert.equal((await notify(ann, { member_id: id, ...note(8) })).body.queued, true);
    assert.equal(ok(await switchApp(false)).on, false);
    const [n] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.notify_notes WHERE member_id = ${id} AND status = 'queued'`;
    assert.equal(n?.n, 0);
    assert.equal((await memberOf(ann)).notifyMail, true);
    assert.equal((await notify(ann, { member_id: id, ...note(9) })).status, 422);
  });

  test('이 앱에서 나가면 받기도 꺼진다', async () => {
    ok(await switchApp(true, owner, other.appId));
    const id = String((await memberOf(carl, other)).id);
    const left = await other.write(carl, 'POST', '/api/community/me/leave', {
      password: CommunitySite.PASSWORD,
    });
    assert.equal(left.status, 204, left.text);
    await drain();
    const [n] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.notify_members WHERE member_id = ${id}`;
    assert.equal(n?.n, 0);
  });
});
