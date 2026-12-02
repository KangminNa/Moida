import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createServer as createTcp, type Server as TcpServer } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type ApiResult, TestUser } from './api-client';

// 받는 사람 목록 (2026-12-01, 사용자 "좋다", 원칙 7 · 8 그대로):
//   관리자가 콘솔에서 목록 · 사람(이름 · 주소)을 넣으면 확인 메일이 가고, 확인한 사람만 받는다. 메일마다 해지 링크
//   에이전트는 목록 이름과 확인된 수만 본다(mail_lists). 초안(mail_list_draft) → 결재 email.app.send → 승인해야 나간다
//   목록마다 하루 한도(기본 1통). 주소로 보내는 길은 없다
// 메일 서버는 TLS 없는 테스트용이라 보내기는 실패한다: 몇 통을 보내려 했는지(연결 수)와 대기열만 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;
let api: ApiClient;
let owner: TestUser;
let smtp: TcpServer;
let device: string;
let connections = 0;
const mark = randomUUID().slice(0, 8);
const listName = `운영팀 ${mark}`;
let listId = '';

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
const listOf = async (): Promise<Json> => {
  const all = ok(await api.get('/api/p/email/lists', owner)).lists as Json[];
  const found = all.find((l) => l.id === listId);
  assert.ok(found, '만든 목록이 보인다');
  return found;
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
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json, text: '' }
    : {
        ok: true,
        body: (result.structuredContent ?? {}) as Json,
        text: result.content[0]?.text ?? '',
      };
}

/** 대표의 일을 내 러너가 빌린 작업 토큰 */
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
      instruction: '운영팀 목록에 오늘의 요약을 메일로',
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

before(async () => {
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
  // MCP는 도구 답의 링크에 사이트 주소를 쓴다: 이 서버의 주소로 정해 둔다 (email-app-news.api.test와 같다)
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '돌무더기',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  const made = await api.request('POST', '/api/devices/runner', owner, {
    requestId: randomUUID(),
    name: `목록 러너 ${mark}`,
  });
  device = String(ok(made, 201).token);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
});
after(async () => {
  // 같은 테스트 DB를 쓰는 다음 파일의 보내기 수에 섞이지 않게 대기열 · 목록을 비우고 메일을 끈다
  await db()`
    DELETE FROM email.deliveries WHERE send_id IN (SELECT id FROM email.sends WHERE kind = 'list')`;
  await db()`DELETE FROM email.lists`;
  await db()`UPDATE email.sends SET status = 'cancelled' WHERE kind = 'list' AND status <> 'done'`;
  await api.request('POST', '/api/plugins/email/disable', owner);
  await db()`DELETE FROM platform.plugin_settings WHERE plugin = 'email'`;
  await api.close();
  smtp.close();
});

describe('받는 사람 목록 (email, 2026-12-01)', () => {
  test('방문자는 목록을 보지도 만들지도 못한다 (403)', async () => {
    assert.equal((await api.get('/api/p/email/lists', TestUser.visitor)).status, 403);
    const res = await api.request('POST', '/api/p/email/lists', TestUser.visitor, { name: 'x' });
    assert.equal(res.status, 403, res.text);
  });

  test('관리자: 목록을 만들고(같은 이름은 409) 사람을 넣으면 확인을 기다린다', async () => {
    ok(await api.request('POST', '/api/p/email/lists', owner, { name: listName }));
    const twice = await api.request('POST', '/api/p/email/lists', owner, { name: listName });
    assert.equal(twice.status, 409, twice.text);
    const all = ok(await api.get('/api/p/email/lists', owner)).lists as Json[];
    listId = String(all.find((l) => l.name === listName)?.id);
    const add = (name: string, address: string) =>
      api.request('POST', `/api/p/email/lists/${listId}/people`, owner, { name, address });
    ok(await add('앤', `ann-${mark}@team.example`));
    ok(await add('밥', `BOB-${mark}@team.example`));
    assert.equal((await add('틀림', 'not-an-address')).status, 422);
    assert.equal(
      (
        await api.request('POST', `/api/p/email/lists/${listId}/people`, TestUser.visitor, {
          name: '몰래',
          address: `x-${mark}@team.example`,
        })
      ).status,
      403,
    );
    const list = await listOf();
    assert.equal(list.dailyMax, 1);
    assert.equal(list.confirmed, 0);
    assert.equal(list.pending, 2);
    const people = list.people as Json[];
    assert.deepEqual(people.map((p) => p.status).sort(), ['pending', 'pending']);
    assert.ok(
      people.some((p) => p.address === `bob-${mark}@team.example`),
      '주소는 소문자로',
    );
  });

  test('에이전트는 이름 · 수만 보고, 확인한 사람이 없으면 초안도 거절된다', async () => {
    const token = await leadToken();
    const seen = await tool(token, 'mail_lists');
    assert.equal(seen.ok, true, JSON.stringify(seen.body));
    const mine = (seen.body.lists as Json[]).find((l) => l.name === listName);
    assert.deepEqual(mine, { name: listName, confirmed: 0, daily_max: 1, today: 0 });
    assert.equal(seen.text.includes('@'), false, '주소는 싣지 않는다');
    assert.equal(seen.text.includes('앤'), false, '사람 이름도 싣지 않는다');
    const none = await tool(token, 'mail_list_draft', {
      request_id: randomUUID(),
      list: listName,
      subject: '오늘',
      body: '본문',
    });
    assert.equal(none.ok, false);
    assert.match(String(none.body.message), /확인한 사람이 없어요/);
    const unknown = await tool(token, 'mail_list_draft', {
      request_id: randomUUID(),
      list: '없는 목록',
      subject: '오늘',
      body: '본문',
    });
    assert.equal(unknown.ok, false);
    assert.match(String(unknown.body.message), /관리자에게 콘솔에서/);
    // 관리 동작은 작업 토큰으로 닿지 않는다 (REST는 관리자 로그인만)
    const res = await fetch(`${api.baseUrl}/api/p/email/lists`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.notEqual(res.status, 200);
  });

  test('확인 메일은 한 사람에 한 통, 확인한 사람만 받는다', async () => {
    const start = connections;
    await deliver();
    assert.equal(connections, start + 2, '두 사람에게 확인 메일');
    const [ann] = await db()<{ token: string }[]>`
      SELECT token FROM email.subscribers WHERE list_id = ${listId} AND address = ${`ann-${mark}@team.example`}`;
    assert.ok(ann);
    ok(await api.request('POST', `/api/p/email/confirm/${ann.token}`, TestUser.visitor));
    const list = await listOf();
    assert.equal(list.confirmed, 1);
    assert.equal(list.pending, 1);
    await deliver();
    assert.equal(connections, start + 2, '확인 메일은 다시 보내지 않는다');
  });

  test('초안은 승인 전에는 나가지 않는다: 콘솔의 보내기도 409, 승인하면 확인한 사람에게만', async () => {
    const token = await leadToken();
    const draft = await tool(token, 'mail_list_draft', {
      request_id: randomUUID(),
      list: listName,
      subject: '아침 요약',
      body: '## 오늘\n\n- 하나',
    });
    assert.equal(draft.ok, true, JSON.stringify(draft.body));
    assert.equal(draft.body.status, 'draft');
    assert.equal(draft.body.recipients, 1);
    assert.equal(draft.body.approval.action, 'email.app.send');
    const sendId = String(draft.body.send_id);
    const start = await api.request('POST', `/api/p/email/sends/${sendId}/start`, owner);
    assert.equal(start.status, 409, start.text);
    const before = connections;
    await deliver();
    assert.equal(connections, before, '승인 전에는 한 통도 없다');
    const [queued] = await db()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.deliveries WHERE send_id = ${sendId}`;
    assert.equal(queued?.n, 0);
    const preview = ok(await api.get(`/api/p/email/app-sends/${sendId}`, owner));
    assert.equal(preview.listId, listId);
    assert.equal(preview.recipients, 1);
    assert.match(String(preview.html), /아침 요약|오늘/);
    assert.equal((await api.get(`/api/p/email/app-sends/${sendId}`, TestUser.visitor)).status, 403);
    // 하루 한도(기본 1통): 같은 날 두 번째 초안은 거절
    const over = await tool(token, 'mail_list_draft', {
      request_id: randomUUID(),
      list: listName,
      subject: '또',
      body: '또',
    });
    assert.equal(over.ok, false);
    assert.match(String(over.body.message), /한도/);
    const asked = await tool(token, 'request_approval', {
      request_id: randomUUID(),
      action: 'email.app.send',
      target_kind: 'email_send',
      target_id: sendId,
      target_version: 1,
      note: '아침 요약',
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
      SELECT status, total FROM email.sends WHERE id = ${sendId}`;
    assert.equal(send?.status, 'sending');
    assert.equal(send?.total, 1, '확인하지 않은 밥은 빠진다');
    await deliver();
    assert.equal(connections, before + 1, '앤에게만 한 통');
    const [used] = await db()<{ n: number }[]>`
      SELECT coalesce(sum(sent), 0)::int AS n FROM email.usage
      WHERE kind = 'list' AND day = (now() AT TIME ZONE 'UTC')::date`;
    assert.ok((used?.n ?? 0) >= 1, '사용량 종류 list');
  });

  test('관리자가 하루 한도를 바꾸면 다시 쓸 수 있고, 반려한 초안은 취소된다', async () => {
    const save = (dailyMax: number, as = owner) =>
      api.request('POST', `/api/p/email/lists/${listId}`, as, {
        name: listName,
        daily_max: dailyMax,
      });
    assert.equal((await save(2, TestUser.visitor)).status, 403);
    assert.equal((await save(4)).status, 400);
    ok(await save(2));
    const token = await leadToken();
    const draft = await tool(token, 'mail_list_draft', {
      request_id: randomUUID(),
      list: listName,
      subject: '두 번째',
      body: '본문',
    });
    assert.equal(draft.ok, true, JSON.stringify(draft.body));
    const asked = await tool(token, 'request_approval', {
      request_id: randomUUID(),
      action: 'email.app.send',
      target_kind: 'email_send',
      target_id: draft.body.send_id,
      target_version: 1,
    });
    const approval = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approval.id}/decide`, owner, {
        version: approval.version,
        decision: 'reject',
      }),
    );
    await drain();
    const [send] = await db()<{ status: string }[]>`
      SELECT status FROM email.sends WHERE id = ${draft.body.send_id}`;
    assert.equal(send?.status, 'cancelled');
    assert.equal((await listOf()).today, 1, '취소한 것은 세지 않는다');
  });

  test('해지 링크로 끊으면 목록에서 빠지고, 관리자는 사람 · 목록을 지운다', async () => {
    const [ann] = await db()<{ token: string }[]>`
      SELECT token FROM email.subscribers WHERE list_id = ${listId} AND address = ${`ann-${mark}@team.example`}`;
    assert.ok(ann);
    ok(await api.request('POST', `/api/p/email/unsubscribe/${ann.token}`, TestUser.visitor));
    let list = await listOf();
    assert.equal(list.confirmed, 0);
    assert.equal((list.people as Json[]).length, 1);
    const bob = (list.people as Json[])[0] as Json;
    const remove = `/api/p/email/lists/${listId}/people/${bob.id}/remove`;
    assert.equal((await api.request('POST', remove, TestUser.visitor)).status, 403);
    ok(await api.request('POST', remove, owner));
    list = await listOf();
    assert.equal((list.people as Json[]).length, 0);
    ok(await api.request('POST', `/api/p/email/lists/${listId}/remove`, owner));
    const all = ok(await api.get('/api/p/email/lists', owner)).lists as Json[];
    assert.equal(
      all.some((l) => l.id === listId),
      false,
    );
  });
});
