import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';
import { OutboxWorker } from '../../platform';

// 발행 계획 (작업장 W4c, docs/작업장.md 15.3): 결과물 버전(글 · 카드뉴스)을 구독 메일 흐름 하나에 보낼 계획.
//   방문자 401 · 보기 권한 403 · 편집 권한 이상이 올린다(보낼 곳은 관리자만 403) · 같은 버전에 기다리는 것은 하나(409)
//   보낼 곳(구독 흐름의 이름)은 관리자만 본다 · 관리자만 정한다(곳이 없으면 422 no_place, 한 번만 409, 같은 곳에 두 번 409)
//   승인하면 그 흐름을 구독한 사람에게만 한 통 (구독 메일의 반복 작업이 보낸다), 카드뉴스의 장은 서명한 링크로
//   에이전트 room_publish는 올리기만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
let worker: OutboxWorker;
let runner: string;
const tag = `발행${randomUUID().slice(0, 6)}`;
const readerName = `pub${randomUUID().slice(0, 6)}`;
const outsiderName = `out${randomUUID().slice(0, 6)}`;
const savedWeb = process.env.MOIDA_WEB_URL;
/** 시험 구독의 흐름 열쇠 (places에서 찾는다) */
let place = '';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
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

async function room(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'design',
    name: `발행 ${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

/** 작업의 글 하나 → 그 버전 id */
async function post(roomId: string, body: string): Promise<{ itemId: string; versionId: string }> {
  const item = ok(
    await api.request('POST', `/api/rooms/${roomId}/posts`, owner, {
      requestId: randomUUID(),
      title: '보낼 글',
      body,
    }),
    201,
  );
  return { itemId: item.id, versionId: item.versions[0].id };
}

async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `${role}${randomUUID().slice(0, 6)}`;
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: SearchSite.emailOf(name),
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  const token = String(new URL(sent.link, 'http://x').searchParams.get('t'));
  ok(await api.request('POST', '/api/w/invites/accept', user, { token }));
  return user;
}

const plan = (roomId: string, who: TestUser, body: Json) =>
  api.request('POST', `/api/rooms/${roomId}/publishes`, who, { requestId: randomUUID(), ...body });

const decide = (id: string, how: 'approve' | 'reject', body: Json, who = owner) =>
  api.request('POST', `/api/publishes/${id}/${how}`, who, body);

before(async () => {
  // 메일 본문의 링크는 웹 주소로 만든다 (없으면 422 mail_closed)
  process.env.MOIDA_WEB_URL = 'http://localhost:3999';
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await SearchSite.open(api, owner);
  worker = api.service(OutboxWorker);
  const name = `publish-runner-${randomUUID().slice(0, 6)}`;
  runner = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  // 구독한 사람 하나 (그 흐름에 보낸다)와 다른 흐름을 구독한 사람 하나 (받지 않는다)
  const reader = await site.reader(readerName);
  const outsider = await site.reader(outsiderName);
  const q = `${tag} 소식`;
  ok(
    await api.request('POST', '/api/subscriptions', reader, {
      q,
      cadence: 'weekly',
      format: 'list',
    }),
    201,
  );
  ok(
    await api.request('POST', '/api/subscriptions', outsider, {
      q: `${tag} 다른 이야기`,
      cadence: 'weekly',
      format: 'list',
    }),
    201,
  );
  const { places } = ok(await api.get('/api/publish-places', owner));
  const found = (places as Json[]).find((p) => String(p.label).includes(q));
  assert.ok(found, '시험 구독의 흐름이 보낼 곳에 있어야 해요');
  assert.equal(found.readers, 1);
  place = found.ref;
});

after(async () => {
  process.env.MOIDA_WEB_URL = savedWeb;
  await api.close();
});

describe('발행 계획 (W4c)', () => {
  test('올리기: 방문자 401 · 보기 403 · 편집 회원은 곳 없이 · 같은 버전 409 · 곳의 이름은 관리자만', async () => {
    const r = await room();
    const { versionId } = await post(r.id, '# 본문\n\n한 줄');
    const body = { itemVersionId: versionId, subject: '이번 주 소식', intro: '첫 문단' };
    assert.equal((await plan(r.id, TestUser.visitor, body)).status, 401);
    const viewer = await member(r.id, 'view');
    const editor = await member(r.id, 'edit');
    assert.equal((await plan(r.id, viewer, body)).status, 403);
    const placed = await plan(r.id, editor, { ...body, place });
    assert.equal(placed.status, 403, placed.text);
    assert.equal((await api.get('/api/publish-places', editor)).status, 403);

    const made = ok(await plan(r.id, editor, body), 201);
    assert.equal(made.state, 'pending');
    assert.equal(made.byKind, 'member');
    assert.equal('placeLabel' in made, false);
    const twice = await plan(r.id, owner, body);
    assert.equal(twice.status, 409, twice.text);
    assert.equal(twice.json().reason, 'publish_open');

    const seen = ok(await api.get(`/api/rooms/${r.id}/publishes`, viewer));
    assert.equal(seen.items.length, 1);
    assert.equal('place' in seen.items[0], false);
    const pending = ok(await api.get('/api/publishes?state=pending', owner));
    assert.ok(pending.items.some((p: Json) => p.id === made.id && p.place === null));
    assert.equal((await api.get('/api/publishes', editor)).status, 403);

    const files = ok(
      await api.request('POST', `/api/rooms/${r.id}/posts`, owner, {
        requestId: randomUUID(),
        title: '긴 글',
        body: 'ㄱ'.repeat(16_001),
      }),
      201,
    );
    const long = await plan(r.id, owner, { ...body, itemVersionId: files.versions[0].id });
    assert.equal(long.status, 422, long.text);
    assert.equal(long.json().reason, 'publish_too_long');

    const gone = await api.request('POST', `/api/publishes/${made.id}/withdraw`, viewer, {
      version: made.version,
    });
    assert.equal(gone.status, 404, gone.text);
    const back = ok(
      await api.request('POST', `/api/publishes/${made.id}/withdraw`, editor, {
        version: made.version,
      }),
    );
    assert.equal(back.state, 'withdrawn');
  });

  test('정하기: 관리자만 · 곳이 없으면 422 no_place · 버리면 끝 (한 번만)', async () => {
    const r = await room();
    const { versionId } = await post(r.id, '버릴 글');
    const editor = await member(r.id, 'edit');
    const made = ok(
      await plan(r.id, editor, { itemVersionId: versionId, subject: '버릴 계획' }),
      201,
    );
    const v = { version: made.version };
    assert.equal((await decide(made.id, 'approve', { ...v, place }, editor)).status, 403);
    const nowhere = await decide(made.id, 'approve', v);
    assert.equal(nowhere.status, 422, nowhere.text);
    assert.equal(nowhere.json().reason, 'no_place');
    const wrong = await decide(made.id, 'approve', { ...v, place: 'daily|list|없는-흐름' });
    assert.equal(wrong.json().reason, 'no_place');
    const no = ok(await decide(made.id, 'reject', { ...v, note: '이번 주는 쉬어요' }));
    assert.equal(no.state, 'rejected');
    const again = await decide(made.id, 'approve', { version: no.version, place });
    assert.equal(again.status, 409, again.text);
  });

  test('에이전트 room_publish: 올리기만 (관리자가 곳을 고른다)', async () => {
    const r = await room();
    const { itemId } = await post(r.id, '에이전트가 보낼 글');
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '이 글 구독 메일로 보내자',
        roomId: r.id,
      }),
      201,
    );
    let job: Json | undefined;
    for (let i = 0; i < 5 && !job; i++) {
      const { jobs } = await call(runner, 'next_jobs', { limit: 5 });
      job = (jobs as Json[]).find((j) => j.task.payload.chat?.chatId === chat.id);
      if (!job) for (let k = 0; k < 200 && (await worker.tick()) > 0; k++);
    }
    assert.ok(job, '일을 빌리지 못했다');
    const args = { request_id: randomUUID(), item_id: itemId, subject: '에이전트 계획' };
    const made = await call(job.run_token, 'room_publish', args);
    assert.equal(made.state, 'pending', JSON.stringify(made));
    assert.equal(made.byKind, 'agent');
    assert.equal('place' in made, false);
    const again = await call(job.run_token, 'room_publish', args);
    assert.equal(again.id, made.id);
  });
});
