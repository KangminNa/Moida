import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { MemberSite } from '../../../testing/member-site';
import { Database, OutboxWorker } from '../../platform';

// 작업 기억 (작업장 W3a, docs/작업장.md 14.1): 줄로 쌓고 고치지 않는다. 주인은 쓰고 · 끝내고 · 제안을 정하고,
// 참여한 회원은 보기만(쓰기 403), 참여하지 않은 회원 404, 방문자 401. 에이전트(room_brief)는 그 일의 작업에 더하고
// 자기 줄은 끝내고 주인 줄은 까닭과 함께 끝낼 것 제안으로. 작업에 묶인 일의 next_jobs에는 room(기억 · 바뀐 것)이 실린다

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
    name: `기억 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `brief${randomUUID().slice(0, 6)}`;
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

const write = (roomId: string, who: TestUser, section: string, body: string) =>
  api.request('POST', `/api/rooms/${roomId}/brief`, who, {
    requestId: randomUUID(),
    section,
    body,
  });

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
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
  runner = await api.connectDevice(owner, 'room-brief-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'room-brief-runner') as Json;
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

describe('작업 기억 (W3a)', () => {
  test('주인이 쓰고 끝낸다. 회원은 보기만, 참여하지 않은 회원 404, 방문자 401', async () => {
    const r = await room();
    const requestId = randomUUID();
    const body = { requestId, section: 'goal', body: '  다음 주까지   글 세 편  ' };
    const line = ok(await api.request('POST', `/api/rooms/${r.id}/brief`, owner, body), 201);
    assert.equal(line.body, '다음 주까지 글 세 편');
    assert.equal(line.byKind, 'owner');
    const again = ok(await api.request('POST', `/api/rooms/${r.id}/brief`, owner, body), 201);
    assert.equal(again.id, line.id, '같은 requestId는 처음 줄');

    assert.equal((await write(r.id, owner, 'mood', '없는 칸')).status, 422);
    assert.equal((await write(r.id, owner, 'goal', 'x'.repeat(301))).status, 422);

    const viewer = await member(r.id, 'view');
    const seen = ok(await api.get(`/api/rooms/${r.id}/brief`, viewer));
    assert.equal(seen.writable, false);
    assert.deepEqual(
      seen.lines.map((l: Json) => l.body),
      ['다음 주까지 글 세 편'],
    );
    const editor = await member(r.id, 'talk');
    assert.equal((await write(r.id, editor, 'goal', '회원은 못 씀')).status, 403);
    const other = await room();
    assert.equal((await api.get(`/api/rooms/${other.id}/brief`, viewer)).status, 404);
    assert.equal((await api.get(`/api/rooms/${r.id}/brief`)).status, 401);
    assert.equal(ok(await api.get(`/api/rooms/${r.id}/brief`, owner)).writable, true);

    const ended = ok(
      await api.request('POST', `/api/brief-lines/${line.id}/end`, owner, {
        version: line.version,
      }),
    );
    assert.ok(ended.endedAt);
    assert.equal(ended.endedBy, 'owner');
    const stale = await api.request('POST', `/api/brief-lines/${line.id}/end`, owner, {
      version: line.version,
    });
    assert.equal(stale.status, 409);
    const after = ok(await api.get(`/api/rooms/${r.id}/brief`, owner));
    assert.equal(after.lines.length, 0);
    assert.equal(after.ended[0].id, line.id);
  });

  test('줄의 글은 DB에서도 고치지 못하고 지우지 못한다', async () => {
    const r = await room();
    const line = ok(await write(r.id, owner, 'decision', '표지는 사진형'), 201);
    await assert.rejects(db.sql`UPDATE workshop.brief_lines SET body = 'x' WHERE id = ${line.id}`);
    await assert.rejects(db.sql`DELETE FROM workshop.brief_lines WHERE id = ${line.id}`);
  });

  test('작업마다 6000자까지', async () => {
    const r = await room();
    for (let i = 0; i < 20; i++)
      ok(await write(r.id, owner, 'next', `${i}`.padEnd(300, '가')), 201);
    const full = await write(r.id, owner, 'next', '하나 더');
    assert.equal(full.status, 422);
    assert.equal(full.json().reason, 'brief_full');
  });

  test('작업에 묶인 일은 기억 · 바뀐 것을 받고 room_brief로 쓴다. 주인 줄은 끝낼 것 제안으로', async () => {
    const r = await room();
    const goal = ok(await write(r.id, owner, 'goal', '카드뉴스 5장'), 201);
    ok(
      await api.request('POST', `/api/rooms/${r.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '초안',
        body: '본문',
      }),
      201,
    );
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '기억을 보고 이어서',
        roomId: r.id,
      }),
      201,
    );
    const job = await turnOf(chat.id);
    assert.equal(job.room.id, r.id);
    assert.deepEqual(
      job.room.brief.map((l: Json) => [l.section, l.body, l.by]),
      [['goal', '카드뉴스 5장', 'owner']],
    );
    assert.equal(job.room.since, null);
    assert.ok(
      job.room.changes.some((c: Json) => c.kind === 'version' && c.text.startsWith('초안 v1')),
      JSON.stringify(job.room.changes),
    );

    const token = job.run_token as string;
    const once = randomUUID();
    const first = {
      request_id: once,
      add: [
        { section: 'decision', body: '2안: 표지 사진형' },
        { section: 'rejected', body: '파란 배경' },
      ],
    };
    const wrote = await call(token, 'room_brief', first);
    assert.equal(wrote.added.length, 2);
    const again = await call(token, 'room_brief', first);
    assert.deepEqual(again.added, wrote.added, '같은 request_id는 처음 결과');

    const noReason = await call(token, 'room_brief', {
      request_id: randomUUID(),
      end: [{ id: goal.id }],
    });
    assert.match(String(noReason.error), /까닭/);
    const mine = wrote.added[1] as string;
    const changed = await call(token, 'room_brief', {
      request_id: randomUUID(),
      end: [{ id: goal.id, reason: '목표가 4장으로 줄었어요' }, { id: mine }],
      add: [{ section: 'goal', body: '카드뉴스 4장' }],
    });
    assert.deepEqual(changed.proposed, [goal.id]);
    assert.deepEqual(changed.ended, [mine]);

    const seen = ok(await api.get(`/api/rooms/${r.id}/brief`, owner));
    const proposed = seen.lines.find((l: Json) => l.id === goal.id);
    assert.equal(proposed.proposedEnd, '목표가 4장으로 줄었어요');
    assert.ok(!seen.lines.some((l: Json) => l.id === mine), '에이전트 줄은 바로 끝난다');
    assert.ok(seen.lines.some((l: Json) => l.body === '카드뉴스 4장' && l.byKind === 'agent'));

    const settled = ok(
      await api.request('POST', `/api/brief-lines/${goal.id}/proposal`, owner, {
        version: proposed.version,
        accept: true,
      }),
    );
    assert.ok(settled.endedAt);
    assert.equal(settled.proposedEnd, null);

    // 다른 작업의 줄은 끝내지 못한다
    const other = await room();
    const foreign = ok(await write(other.id, owner, 'goal', '다른 작업'), 201);
    const blocked = await call(token, 'room_brief', {
      request_id: randomUUID(),
      end: [{ id: foreign.id, reason: '남의 줄' }],
    });
    assert.match(String(blocked.error), /이 작업의 기억 줄이 아니에요/);
  });

  test('작업이 없는 일은 room이 null이고 room_brief는 no_room', async () => {
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '작업 없는 대화',
      }),
      201,
    );
    const job = await turnOf(chat.id);
    assert.equal(job.room, null);
    const answer = await call(job.run_token, 'room_brief', {
      request_id: randomUUID(),
      add: [{ section: 'next', body: '없음' }],
    });
    assert.match(String(answer.error), /작업장의 작업이 없어요/);
  });
});
