import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { MemberSite } from '../../../testing/member-site';
import { Database, OutboxWorker } from '../../platform';

// 회원의 요청 (작업장 W3b, docs/작업장.md 14.2): 요청 권한(request) 이상인 회원이 남기고(comment 이하 403, 참여하지 않으면 404,
// 방문자 401, 관리자 403), 회원은 자기 요청만 보고 거둔다. 관리자는 주소와 함께 보고 승인 · 거절한다(한 번만, 409).
// 승인하면 그 작업에 묶인 작업장 범위의 대화가 열리고, 그 대화의 일은 작업장 · 맡기기 도구만 받고(보관함 도구 없음)
// 나에 대한 기록을 받지 않으며 브라우저 · 코드 일을 맡기지 못한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: MemberSite;
let db: Database;
let worker: OutboxWorker;
let runner: string;
let restoreReviewer: (() => Promise<void>) | undefined;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `요청 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `req${randomUUID().slice(0, 6)}`;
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

const ask = (roomId: string, who: TestUser | undefined, body: string, extra: Json = {}) =>
  api.request('POST', `/api/rooms/${roomId}/requests`, who, {
    requestId: randomUUID(),
    body,
    ...extra,
  });

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content?: { text: string }[];
  };
  if (result.isError) return { error: result.content?.map((c) => c.text).join(' ') ?? '' };
  return result.structuredContent ?? {};
}

async function turnOf(chatId: string): Promise<Json> {
  for (let i = 0; i < 5; i++) {
    const { jobs } = await call(runner, 'next_jobs', { limit: 5 });
    const job = (jobs as Json[]).find((j) => j.task.payload.chat?.chatId === chatId);
    if (job) return job;
    await drain();
  }
  throw new Error('일을 빌리지 못했다');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await MemberSite.open(api, owner);
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  restoreReviewer = await pauseGateReviewer(api, owner);
  runner = await api.connectDevice(owner, 'request-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'request-runner') as Json;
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

describe('회원의 요청 (W3b)', () => {
  test('요청 권한 이상만 남긴다. 회원은 자기 것만, 관리자는 주소와 함께 본다', async () => {
    const r = await room();
    const asker = await member(r.id, 'request');
    const body = { requestId: randomUUID(), body: '  3장 문구를 더 짧게  ' };
    const made = ok(await api.request('POST', `/api/rooms/${r.id}/requests`, asker, body), 201);
    assert.equal(made.body, '3장 문구를 더 짧게');
    assert.equal(made.state, 'pending');
    assert.equal(made.chatId, undefined, '회원에게는 대화를 싣지 않는다');
    const again = ok(await api.request('POST', `/api/rooms/${r.id}/requests`, asker, body), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 요청');

    const commenter = await member(r.id, 'comment');
    assert.equal((await ask(r.id, commenter, '나도')).status, 403);
    const talker = await member(r.id, 'talk');
    ok(await ask(r.id, talker, '표지 사진 바꿔 주세요'), 201);
    assert.equal((await ask(r.id, owner, '관리자는 요청하지 않는다')).status, 403);
    assert.equal((await ask(r.id, undefined, '방문자')).status, 401);
    const other = await room();
    assert.equal((await ask(other.id, asker, '참여하지 않은 작업')).status, 404);
    assert.ok((await ask(r.id, asker, 'x'.repeat(2001))).status >= 400);

    const mine = ok(await api.get(`/api/rooms/${r.id}/requests`, asker));
    assert.deepEqual(
      mine.items.map((i: Json) => i.body),
      ['3장 문구를 더 짧게'],
    );
    const all = ok(await api.get(`/api/rooms/${r.id}/requests`, owner));
    assert.equal(all.items.length, 2);
    assert.ok(all.items.every((i: Json) => typeof i.memberEmail === 'string'));
    const pending = ok(await api.get(`/api/room-requests?state=pending&roomId=${r.id}`, owner));
    assert.equal(pending.items.length, 2);
    assert.equal((await api.get('/api/room-requests', asker)).status, 403);
    assert.equal((await api.get('/api/room-requests?state=done', owner)).status, 400);
  });

  test('회원이 거두고, 한 번 정한 요청은 다시 정하지 못한다. DB에서도 본문을 고치지 못한다', async () => {
    const r = await room();
    const asker = await member(r.id, 'request');
    const made = ok(await ask(r.id, asker, '거둘 요청'), 201);
    const stranger = await member(r.id, 'request');
    const theirs = await api.request('POST', `/api/room-requests/${made.id}/withdraw`, stranger, {
      version: made.version,
    });
    assert.equal(theirs.status, 404);
    const gone = ok(
      await api.request('POST', `/api/room-requests/${made.id}/withdraw`, asker, {
        version: made.version,
      }),
    );
    assert.equal(gone.state, 'withdrawn');
    const late = await api.request('POST', `/api/room-requests/${made.id}/approve`, owner, {
      version: gone.version,
    });
    assert.equal(late.status, 409);
    assert.equal(late.json().reason, 'request_decided');

    const kept = ok(await ask(r.id, asker, '본문은 그대로'), 201);
    await assert.rejects(
      db.sql`UPDATE workshop.room_requests SET body = 'x' WHERE id = ${kept.id}`,
    );
    await assert.rejects(db.sql`DELETE FROM workshop.room_requests WHERE id = ${kept.id}`);
    const no = ok(
      await api.request('POST', `/api/room-requests/${kept.id}/reject`, owner, {
        version: kept.version,
        note: '이번 주는 어려워요',
      }),
    );
    assert.equal(no.state, 'rejected');
    assert.equal(no.chatId, null);
    const seen = ok(await api.get(`/api/rooms/${r.id}/requests`, asker));
    assert.equal(seen.items.find((i: Json) => i.id === kept.id).note, '이번 주는 어려워요');
  });

  test('승인하면 작업장 범위의 대화가 열리고, 그 일은 작업장 · 맡기기 도구만 받는다', async () => {
    const r = await room();
    ok(
      await api.request('POST', '/api/profile/notes', owner, {
        requestId: randomUUID(),
        block: 'me',
        body: '관리자만 아는 기록',
      }),
      201,
    );
    const asker = await member(r.id, 'request');
    const made = ok(await ask(r.id, asker, '3장 문구를 더 짧게'), 201);
    const yes = ok(
      await api.request('POST', `/api/room-requests/${made.id}/approve`, owner, {
        version: made.version,
        note: '말투는 그대로',
      }),
    );
    assert.equal(yes.state, 'approved');
    assert.ok(yes.chatId);
    const twice = await api.request('POST', `/api/room-requests/${made.id}/approve`, owner, {
      version: yes.version,
    });
    assert.equal(twice.status, 409);

    const chat = ok(await api.get(`/api/chats/${yes.chatId}`, owner));
    assert.equal(chat.chat.roomId, r.id);
    const job = await turnOf(yes.chatId);
    assert.equal(job.room.id, r.id);
    assert.deepEqual(job.profile, [], '작업장 범위의 일에는 나에 대한 기록이 없다');
    const message = String(job.instruction);
    assert.match(message, /3장 문구를 더 짧게/);
    assert.match(message, /말투는 그대로/);
    assert.doesNotMatch(message, /@/, '회원 주소는 대화에 싣지 않는다');

    const token = job.run_token as string;
    const listed = (await api.mcp(token, 'tools/list', {})).json().result as { tools: Json[] };
    const names = listed.tools.map((t) => String(t.name));
    assert.ok(names.includes('room') && names.includes('delegate_task'), names.join(','));
    assert.ok(!names.includes('search_sessions') && !names.includes('get_settings'));
    const blocked = await call(token, 'search_sessions', { query: '기록' });
    assert.ok(blocked.error, '보관함 도구는 부르지 못한다');
    const seen = await call(token, 'room');
    assert.equal(seen.error, undefined, JSON.stringify(seen));

    const browse = await call(token, 'delegate_task', {
      subtasks: [
        { request_id: 'b1', title: '사이트 보기', instruction: '로그인해서 본다', kind: 'browse' },
      ],
    });
    assert.match(String(browse.error), /맡겨요/);
  });

  test('보관한 작업의 요청은 승인하지 못한다 (422)', async () => {
    const r = await room();
    const asker = await member(r.id, 'request');
    const made = ok(await ask(r.id, asker, '보관 전에 남긴 요청'), 201);
    const full = ok(await api.get(`/api/rooms/${r.id}`, owner));
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: full.room.version,
        archived: true,
      }),
    );
    const res = await api.request('POST', `/api/room-requests/${made.id}/approve`, owner, {
      version: made.version,
    });
    assert.equal(res.status, 422);
    assert.equal(res.json().reason, 'room_archived');
  });
});
