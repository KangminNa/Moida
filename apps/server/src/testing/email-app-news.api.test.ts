import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Server as TcpServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { CommunitySite } from './community-site';

// 앱 소식 메일 (2026-12-01, 사용자 "A로 해줘": 보낼 때마다 승인, 원칙 7 그대로):
//   받는 사람 = 그 앱의 확인된 구독자 + 그 앱 소식 받기를 켠 회원 (주소마다 한 통, 주소는 함수 · AI에 가지 않는다)
//   앱 함수의 broadcast → 보낼 준비(ready) → 관리자가 콘솔에서 보내기. 에이전트의 mail_app_draft → 결재 email.app.send → 승인
//   앱마다 하루 한도 · 보내지 않는 시간대, 연결한 글을 기다리고 24시간이면 취소, 해지 링크로 회원의 받기를 끈다
// 함수 칸 대신 테스트용 칸이 호출 토큰으로 api/fn/modules를 부른다 (email-notify.api.test와 같은 방식).
// 메일 서버는 TLS 없는 테스트용이라 보내기는 실패한다: 몇 통을 보내려 했는지(연결 수)와 대기열만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let fnRunner: Server;
let smtp: TcpServer;
let device: string;
let connections = 0;
let ann: TestUser;
let bob: TestUser;
const mark = randomUUID().slice(0, 8);
const slug = `appnews-${mark}`;

const MANIFEST = {
  members: true,
  functions: { mod: { call: 'member' } },
  modules: { email: {} },
};
const FILES = { 'functions/mod.ts': "export default async () => 'mod';\n" };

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
  assert.ok(job, '반복 작업 deliver가 등록됐다');
  await api.service(OutboxWorker).runJob(job);
};

/** 함수 칸 대신: 받은 호출 토큰으로 서버의 api/fn/modules를 부르고 그 답을 돌려준다 */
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

/** 앱 함수에서 메일 모듈의 동작 하나 */
async function fn(action: string, input: Json = {}): Promise<Json> {
  return ok(
    await site.write(ann, 'POST', '/api/community/fn/mod', { plugin: 'email', action, input }),
  ).output as Json;
}

async function memberOf(as: TestUser): Promise<Json> {
  return ok(await site.at('/api/community/me', { as })).member as Json;
}

const optIn = async (as: TestUser, on: boolean) => {
  const member = ok(await site.write(as, 'POST', '/api/community/me/app-news', { on }));
  await drain();
  return member;
};

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

/** 대표의 일을 내 러너가 빌린 작업 토큰 (대표는 email.app.send를 승인 동작에 넣지 않아도 올린다) */
async function leadToken(): Promise<string> {
  let lead = ok(await api.get('/api/agents/lead', owner)).lead as Json | null;
  if (!lead) {
    ok(
      await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '시작' }),
      201,
    );
    lead = ok(await api.get('/api/agents/lead', owner)).lead as Json;
  }
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: lead.id,
      instruction: '앱 구독자에게 오늘의 요약을 메일로',
    }),
    201,
  );
  for (let round = 0; round < 20; round++) {
    const next = await tool(device, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const job = (next.body.jobs as Json[]).find((j) => (j.task as Json).id === task.id);
    if (job) return String(job.run_token);
  }
  throw new Error('빌린 일이 없다');
}

const settings = (values: Json, as = owner) =>
  api.request('POST', `/api/p/email/apps/${site.appId}/mail`, as, {
    daily_max: 1,
    quiet_from: null,
    quiet_to: null,
    time_zone: 'Asia/Seoul',
    sender_name: null,
    post_notices: true,
    ...values,
  });

before(async () => {
  fnRunner = createServer((req, res) => {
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
  await new Promise<void>((r) => fnRunner.listen(0, '127.0.0.1', () => r()));
  process.env.MOIDA_FUNCTIONS_URL = `http://127.0.0.1:${(fnRunner.address() as AddressInfo).port}`;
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
        subscriptions: 'true',
      },
    }),
  );
  // MCP는 도구 답의 링크에 사이트 주소를 쓴다: 이 서버의 주소로 정해 둔다 (email-news.api.test와 같다)
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '돌무더기',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  site = await CommunitySite.openPage(api, owner, slug, { members: true });
  await site.deploy(owner, MANIFEST, 201, { files: FILES });
  ann = await site.member(`ann_news_${mark}`, '앤소식');
  bob = await site.member(`bob_news_${mark}`, '밥소식');
  const made = await api.request('POST', '/api/devices/runner', owner, {
    requestId: randomUUID(),
    name: `앱 소식 러너 ${mark}`,
  });
  device = String(ok(made, 201).token);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
});
after(async () => {
  // 같은 테스트 DB를 쓰는 다음 파일이 보게 메일을 끄고 설정을 비운다 (email-notify.api.test와 같다)
  // 남은 앱 소식이 다음 파일(email-notify.api.test)의 보내기 횟수에 섞이지 않게 대기열을 비운다
  await db()`
    DELETE FROM email.deliveries WHERE send_id IN (
      SELECT id FROM email.sends WHERE app_id = ${site.appId})`;
  await db()`UPDATE email.sends SET status = 'cancelled' WHERE app_id = ${site.appId} AND status <> 'done'`;
  await api.request('POST', '/api/plugins/email/disable', owner);
  await db()`DELETE FROM platform.plugin_settings WHERE plugin = 'email'`;
  await api.close();
  fnRunner.close();
  smtp.close();
});

describe('앱 소식 메일 (email, 2026-12-01)', () => {
  test('audience · broadcast는 REST로 없는 경로다 (방문자 · 관리자 모두): 앱 함수만 부른다', async () => {
    for (const as of [TestUser.visitor, owner]) {
      assert.equal((await api.request('POST', '/api/p/email/app-audience', as, {})).status, 404);
      const res = await api.request('POST', '/api/p/email/app-broadcast', as, {
        request_id: 'x',
        subject: '제목',
        body: '본문',
      });
      assert.equal(res.status, 404, res.text);
    }
  });

  test('받는 사람이 없으면 broadcast는 422, 회원이 켜면 수만 보인다 (기본은 꺼짐)', async () => {
    assert.deepEqual((await fn('audience')).body, { subscribers: 0, members: 0, total: 0 });
    const none = await fn('broadcast', { request_id: 'r0', subject: '오늘', body: '본문' });
    assert.equal(none.status, 422, JSON.stringify(none.body));
    assert.equal((await memberOf(ann)).appNewsMail, false);
    assert.equal((await optIn(ann, true)).appNewsMail, true);
    await optIn(bob, true);
    const people = (await fn('audience')).body as Json;
    assert.deepEqual(people, { subscribers: 0, members: 2, total: 2 });
    assert.equal(JSON.stringify(people).includes('@'), false, '주소는 싣지 않는다');
  });

  test('같은 주소의 방문자 구독과 회원은 한 통 (방문자 구독은 회원 줄과 따로 남는다)', async () => {
    const [row] = await db()<{ address: string }[]>`
      SELECT address FROM email.subscribers WHERE app_id = ${site.appId} AND member_id IS NOT NULL LIMIT 1`;
    assert.ok(row);
    ok(
      await api.request('POST', '/api/p/email/subscribe', TestUser.visitor, {
        address: row.address,
        agree: true,
        apps: [slug],
      }),
    );
    await db()`
      UPDATE email.subscribers SET status = 'active', confirmed_at = now()
      WHERE app_id = ${site.appId} AND member_id IS NULL`;
    assert.deepEqual((await fn('audience')).body, { subscribers: 1, members: 2, total: 2 });
  });

  test('broadcast는 보낼 준비(ready)까지만, 같은 요청은 한 통, 하루 한도(기본 1)를 넘으면 422', async () => {
    const made = await fn('broadcast', {
      request_id: 'r1',
      subject: '오늘의 요약',
      body: '**셋**',
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(made.body.status, 'ready');
    assert.equal(made.body.approval, null, '함수의 소식은 관리자가 콘솔에서 보낸다');
    assert.equal(made.body.recipients, 2);
    const again = await fn('broadcast', { request_id: 'r1', subject: '다른', body: '다른' });
    assert.equal(again.body.send_id, made.body.send_id);
    const over = await fn('broadcast', { request_id: 'r2', subject: '또', body: '또' });
    assert.equal(over.status, 422, JSON.stringify(over.body));
    assert.match(String(over.body.message), /한도/);
    const [n] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.deliveries WHERE send_id = ${made.body.send_id}`;
    assert.equal(n?.n, 0, '보내기를 누르기 전에는 대기열에 없다');
  });

  test('설정은 관리자만: 하루 1~3통, 모르는 시간대 · 반쪽 시간대는 거절', async () => {
    assert.equal((await settings({ daily_max: 2 }, TestUser.visitor)).status, 403);
    assert.equal((await settings({ daily_max: 4 })).status, 400);
    assert.equal((await settings({ time_zone: 'Mars/Base' })).status, 422);
    assert.equal((await settings({ quiet_from: 22 })).status, 422);
    ok(await settings({ daily_max: 2, sender_name: '오늘의 카페' }));
    const read = ok(await api.get(`/api/p/email/apps/${site.appId}/mail`, owner));
    assert.equal(read.dailyMax, 2);
    assert.equal(read.senderName, '오늘의 카페');
    assert.equal(read.today, 1);
    assert.equal(read.audience.total, 2);
    assert.equal((read.sends as Json[])[0]?.kind, 'app');
    assert.equal(
      (await api.get(`/api/p/email/apps/${site.appId}/mail`, TestUser.visitor)).status,
      403,
    );
  });

  test('보내지 않는 시간대 안이면 보내기를 눌러도 그 시간대가 끝날 때까지 기다린다', async () => {
    const [h] = await db()<{ hour: number }[]>`
      SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Seoul')::int AS hour`;
    const hour = h?.hour ?? 0;
    ok(await settings({ daily_max: 2, quiet_from: hour, quiet_to: (hour + 1) % 24 }));
    const made = await fn('broadcast', { request_id: 'r3', subject: '밤 소식', body: '본문' });
    ok(await api.request('POST', `/api/p/email/sends/${made.body.send_id}/start`, owner));
    const [send] = await db()<{ status: string; total: number; send_after: Date | null }[]>`
      SELECT status, total, send_after FROM email.sends WHERE id = ${made.body.send_id}`;
    assert.equal(send?.status, 'sending');
    assert.equal(send?.total, 2, '같은 주소는 한 통');
    assert.ok(send?.send_after && send.send_after.getTime() > Date.now());
    const start = connections;
    await deliver();
    assert.equal(connections, start, '시간대가 끝나기 전에는 보내지 않는다');
    await db()`UPDATE email.sends SET send_after = now() - interval '1 minute' WHERE id = ${made.body.send_id}`;
    await deliver();
    assert.equal(connections, start + 2, '시간대가 지나면 받는 사람마다 한 통');
    const [used] = await db()<{ n: number }[]>`
      SELECT coalesce(sum(sent), 0)::int AS n FROM email.usage
      WHERE kind = 'app' AND day = (now() AT TIME ZONE 'UTC')::date`;
    assert.ok((used?.n ?? 0) >= 2, '사용량 종류 app');
  });

  test('연결한 글이 공개되지 않으면 기다리고(waiting), 24시간이 지나면 취소', async () => {
    ok(await settings({ daily_max: 3 }));
    const made = await fn('broadcast', {
      request_id: 'r4',
      subject: '새 글 소개',
      body: '본문',
      posts: [randomUUID()],
    });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    ok(await api.request('POST', `/api/p/email/sends/${made.body.send_id}/start`, owner));
    const status = async () =>
      (
        await db()<
          { status: string }[]
        >`SELECT status FROM email.sends WHERE id = ${made.body.send_id}`
      )[0]?.status;
    assert.equal(await status(), 'waiting');
    await deliver();
    assert.equal(await status(), 'waiting');
    await db()`UPDATE email.sends SET started_at = now() - interval '25 hours' WHERE id = ${made.body.send_id}`;
    await deliver();
    assert.equal(await status(), 'cancelled');
  });

  test('에이전트는 초안만: 승인해야 대기열에 오른다 (콘솔의 보내기로는 나가지 않는다), 승인 화면은 미리 보기', async () => {
    ok(await settings({ daily_max: 3 }));
    await db()`DELETE FROM email.sends WHERE app_id = ${site.appId} AND kind = 'app' AND status = 'cancelled'`;
    const token = await leadToken();
    const people = await tool(token, 'mail_audience', { app: slug });
    assert.equal(people.ok, true, JSON.stringify(people.body));
    assert.equal(people.body.total, 2);
    const draft = await tool(token, 'mail_app_draft', {
      request_id: randomUUID(),
      app: slug,
      subject: '에이전트의 요약',
      body: '## 오늘\n\n- 하나',
    });
    assert.equal(draft.ok, true, JSON.stringify(draft.body));
    assert.equal(draft.body.status, 'draft');
    assert.equal(draft.body.approval.action, 'email.app.send');
    const start = await api.request(
      'POST',
      `/api/p/email/sends/${draft.body.send_id}/start`,
      owner,
    );
    assert.equal(start.status, 409, start.text);
    const preview = ok(await api.get(`/api/p/email/app-sends/${draft.body.send_id}`, owner));
    assert.equal(preview.recipients, 2);
    assert.match(
      String(preview.html),
      new RegExp(`앱 ${slug}`),
      '머리 이름은 앱 이름 (보내는 이름을 비웠다)',
    );
    assert.equal(
      (await api.get(`/api/p/email/app-sends/${draft.body.send_id}`, TestUser.visitor)).status,
      403,
    );
    const asked = await tool(token, 'request_approval', {
      request_id: randomUUID(),
      action: 'email.app.send',
      target_kind: 'email_send',
      target_id: draft.body.send_id,
      target_version: 1,
      note: '오늘의 요약',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
        version: approval.version,
        decision: 'approve',
      }),
    );
    await drain();
    const [send] = await db()<{ status: string; total: number }[]>`
      SELECT status, total FROM email.sends WHERE id = ${draft.body.send_id}`;
    assert.equal(send?.status, 'sending');
    assert.equal(send?.total, 2);
  });

  test('회원 줄의 해지 링크로 끊으면 내 정보의 이 앱 소식 받기도 꺼진다', async () => {
    const id = String((await memberOf(ann)).id);
    const [row] = await db()<{ token: string }[]>`
      SELECT token FROM email.subscribers WHERE member_id = ${id}`;
    assert.ok(row);
    ok(await api.request('POST', `/api/p/email/unsubscribe/${row.token}`, TestUser.visitor));
    await drain();
    assert.equal((await memberOf(ann)).appNewsMail, false);
    const left = await db()`SELECT 1 FROM email.subscribers WHERE member_id = ${id}`;
    assert.equal(left.length, 0);
  });

  test('새 글마다 소식 스위치는 모듈 탭에서 관리자만', async () => {
    const usage = ok(await api.get(`/api/p/email/apps/${site.appId}/usage`, owner));
    const sw = (usage.switches as Json[]).find((s) => s.key === 'postNotices') as Json;
    assert.equal(sw.on, true);
    const path = `/api/p/email/${String(sw.path)}`;
    assert.equal((await api.request('POST', path, TestUser.visitor, { on: false })).status, 403);
    assert.equal(ok(await api.request('POST', path, owner, { on: false })).on, false);
    assert.equal(
      ok(await api.get(`/api/p/email/apps/${site.appId}/mail`, owner)).postNotices,
      false,
    );
  });
});
