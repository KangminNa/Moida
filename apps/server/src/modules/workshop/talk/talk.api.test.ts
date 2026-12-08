import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { MemberSite } from '../../../testing/member-site';
import { Database } from '../../platform';

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): 대화 권한(talk)의 회원만 (관리자 · request 이하 403, 참여하지 않으면 404,
// 방문자 401). 관리자가 예산(USD)을 정해야 열리고, API 키로 로그인한 엔진이 있어야 하며, 이번 달 예산을 다 쓰면 새 말을 받지 않는다.
// 그 대화의 일은 via: member로 관리자의 말이 아니고, 러너의 자기 로그인 · 구독으로는 빌려 가지 못한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;
let db: Database;
let runner: string;
let restoreReviewer: (() => Promise<void>) | undefined;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));
const anthropicKey = (): string => `sk-ant-api03-${randomUUID().replaceAll('-', '')}`;

async function room(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `대화 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `talk${randomUUID().slice(0, 6)}`;
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: MemberSite.emailOf(name),
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', user, { token: tokenOf(sent.link) }));
  return user;
}

async function budget(roomId: string, usd: number | null): Promise<ApiResult> {
  const { room: r } = ok(await api.get(`/api/rooms/${roomId}`, owner));
  return api.request('PATCH', `/api/rooms/${roomId}`, owner, {
    version: r.version,
    talkBudget: usd,
  });
}

const say = (roomId: string, who: TestUser | undefined, text: string, requestId = randomUUID()) =>
  api.request('POST', `/api/rooms/${roomId}/talk`, who, { requestId, text });

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, res.text);
  return result.structuredContent ?? {};
}

async function jobsFor(chatId: string, ownLogins: string[]): Promise<Json[]> {
  const { jobs } = await call(runner, 'next_jobs', {
    limit: 5,
    tools: ['claude'],
    own_logins: ownLogins,
  });
  return (jobs as Json[]).filter((j) => j.task.payload.chat?.chatId === chatId);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
  db = api.service(Database);
  restoreReviewer = await pauseGateReviewer(api, owner);
  runner = await api.connectDevice(owner, 'talk-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'talk-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
});
after(async () => {
  await restoreReviewer?.();
  await api.close();
});

describe('회원의 대화 (W3c)', () => {
  test('대화 권한의 회원만. 예산이 없으면 닫혀 있고, 예산은 USD로 정한다', async () => {
    const r = await room();
    const talker = await member(r.id, 'talk');
    const asker = await member(r.id, 'request');
    const closed = ok(await api.get(`/api/rooms/${r.id}/talk`, talker));
    assert.deepEqual([closed.chatId, closed.lines, closed.busy], [null, [], false]);
    assert.equal(closed.closed, 'talk_closed');
    const no = await say(r.id, talker, '안녕하세요');
    assert.equal(no.status, 422);
    assert.equal(no.json().reason, 'talk_closed');

    assert.equal((await api.get(`/api/rooms/${r.id}/talk`, owner)).status, 403);
    assert.equal((await say(r.id, owner, '관리자')).status, 403);
    assert.equal((await api.get(`/api/rooms/${r.id}/talk`, asker)).status, 403);
    assert.equal((await say(r.id, asker, '요청 권한')).status, 403);
    assert.equal((await api.get(`/api/rooms/${r.id}/talk`, TestUser.visitor)).status, 401);
    const other = await room();
    assert.equal((await api.get(`/api/rooms/${other.id}/talk`, talker)).status, 404);

    assert.equal((await budget(r.id, -1)).status, 422);
    assert.equal((await budget(r.id, 1001)).status, 422);
    const { room: r2 } = ok(await api.get(`/api/rooms/${r.id}`, owner));
    const bad = await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
      version: r2.version,
      talkBudget: '5',
    });
    assert.equal(bad.status, 400);
    ok(await budget(r.id, 2.5));
    const detail = ok(await api.get(`/api/rooms/${r.id}`, owner));
    assert.equal(detail.talk.budget, 2.5);
    assert.equal(detail.talk.spent, 0);
    assert.match(detail.talk.month, /^\d{4}-\d{2}$/);
    ok(await budget(r.id, null));
    assert.equal(ok(await api.get(`/api/rooms/${r.id}`, owner)).talk.budget, null);
  });

  test('API 키 엔진이 있어야 말한다. 회원의 말은 관리자의 말이 아니고, 러너의 자기 로그인으로는 돌지 않는다', async () => {
    const r = await room();
    const talker = await member(r.id, 'talk');
    ok(await budget(r.id, 1));
    // 구독 로그인으로 바꾸면 API 키 엔진이 없다 (엔진마다 로그인 하나)
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    const noEngine = await say(r.id, talker, '표지 시안 하나 더');
    assert.equal(noEngine.status, 422);
    assert.equal(noEngine.json().reason, 'talk_no_engine');
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/talk`, talker)).closed, 'talk_no_engine');

    ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: anthropicKey() }));
    const requestId = randomUUID();
    const sent = ok(await say(r.id, talker, '  표지 시안 하나 더  ', requestId));
    assert.equal(sent.closed, null);
    assert.equal(sent.busy, true);
    assert.deepEqual(
      sent.lines.map((l: Json) => [l.from, l.text]),
      [['member', '표지 시안 하나 더']],
    );
    const again = ok(await say(r.id, talker, '표지 시안 하나 더', requestId));
    assert.equal(again.chatId, sent.chatId, '같은 requestId는 한 번만');
    assert.equal(again.lines.length, 1);
    const extra = ok(await say(r.id, talker, '색은 파란 쪽으로'));
    assert.deepEqual(
      extra.lines.map((l: Json) => l.text),
      ['표지 시안 하나 더', '색은 파란 쪽으로'],
      '답을 기다리는 중의 말은 덧붙인 말',
    );

    // 다른 회원은 자기 대화를 따로 가진다
    const second = await member(r.id, 'talk');
    const theirs = ok(await api.get(`/api/rooms/${r.id}/talk`, second));
    assert.equal(theirs.chatId, null);

    // 관리자의 콘솔: 회원의 대화로 보인다 (작업장 범위)
    const { chats } = ok(await api.get('/api/chats', owner)) as { chats: Json[] };
    const row = chats.find((c) => c.id === sent.chatId) as Json;
    assert.equal(row.roomId, r.id);
    assert.ok(typeof row.memberId === 'string');

    assert.equal(
      (await jobsFor(sent.chatId, ['claude'])).length,
      0,
      '자기 로그인 러너는 빌리지 못한다',
    );
    const [job] = await jobsFor(sent.chatId, []);
    assert.ok(job, '서버의 API 키 로그인으로 빌린다');
    assert.equal(job.task.payload.chat.via, 'member');
    const [root] = await db.sql<{ payload: Json }[]>`
      SELECT payload FROM task.tasks WHERE id = ${job.task.id as string}`;
    assert.equal(root?.payload.chat.via, 'member');
  });

  test('이번 달 예산을 다 쓰면 새 말을 받지 않는다 (도는 일은 끝까지)', async () => {
    const r = await room();
    const talker = await member(r.id, 'talk');
    ok(await api.request('PUT', '/api/ai/claude/key', owner, { token: anthropicKey() }));
    ok(await budget(r.id, 0.5));
    const sent = ok(await say(r.id, talker, '요약해 주세요'));
    const [job] = await jobsFor(sent.chatId, []);
    assert.ok(job);
    const report = await call(runner, 'report_progress', {
      task_id: job.task.id,
      events: [],
      run_usage: { method: 'api_key', input_tokens: 10, output_tokens: 10, cost_usd: 0.6 },
    });
    assert.ok(report);
    const detail = ok(await api.get(`/api/rooms/${r.id}`, owner));
    assert.equal(detail.talk.spent, 0.6);
    const more = await api.mcp(job.run_token as string, 'tools/call', {
      name: 'delegate_task',
      arguments: await DesignPlan.before(api, job.run_token as string, 'delegate_task', {
        subtasks: [{ request_id: 'w1', title: '더 찾기', instruction: '자료를 더 찾는다' }],
      }),
    });
    const refused = more.json().result as { isError?: boolean; content?: { text: string }[] };
    assert.equal(refused.isError, true, more.text);
    assert.match(String(refused.content?.[0]?.text), /예산/);
    const full = await say(r.id, talker, '하나 더');
    assert.equal(full.status, 422);
    assert.equal(full.json().reason, 'talk_budget');
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/talk`, talker)).closed, 'talk_budget');
    ok(await budget(r.id, 5));
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/talk`, talker)).closed, null);
  });
});
