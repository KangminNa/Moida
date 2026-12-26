import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 팀의 대화 · 세션 · 컴퓨터 (O5a 2026-12-23, docs/팀.md): 모두가 읽고, 바꾸는 것은 자기 것만.
// 팀원의 일은 자기 컴퓨터의 앱만 빌리고 관리자의 구독(서버 러너 · 관리자의 앱)으로 돌지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let memberId: string;
let server: string;
const hubs: Record<'owner' | 'member', { id: string; token: string; link: TestHub }> = {} as never;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}
const post = (path: string, who: TestUser, body: Json = {}) => api.request('POST', path, who, body);
const open = (who: TestUser, target: string | null, message = '정리해 줘') =>
  post('/api/chats', who, {
    requestId: randomUUID(),
    message,
    ...(target ? { target } : {}),
  });

async function call(token: string, name: string, args: Json): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const { result } = res.json() as Json;
  assert.ok(result, res.text);
  if (result.isError) return { error: JSON.parse(result.content[0]?.text ?? '{}') };
  return result.structuredContent;
}
/** 빌린 일의 수. own: 그 컴퓨터에 자기 Claude 로그인이 있다 (앱의 "내 Claude 로그인") */
const lease = async (token: string, own = false): Promise<number> => {
  const args = { tools: ['claude'], own_logins: own ? ['claude'] : [], wait_seconds: 0, limit: 10 };
  const got = await call(token, 'next_jobs', args);
  assert.ok(got.jobs, JSON.stringify(got));
  return got.jobs.length;
};

async function computer(who: TestUser, name: string) {
  const token = await TestHub.device(api, who, name);
  const link = await TestHub.ready(api, token, { name });
  const list = ok(await api.get('/api/hubs', who)).hubs as Json[];
  return { id: String(list.find((h) => h.name === name)?.id), token, link };
}

const push = (token: string, sessionId: string, cwd: string) =>
  call(token, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `projects/-w/${sessionId}.jsonl`,
    from_byte: 0,
    data: Buffer.from(
      `${JSON.stringify({
        type: 'user',
        uuid: randomUUID(),
        sessionId,
        cwd,
        version: '2.1.300',
        timestamp: '2026-12-23T00:00:01Z',
        message: { role: 'user', content: '배포 순서 정리' },
      })}\n`,
    ).toString('base64'),
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ({ user: member, id: memberId } = await api.joinMember(owner, '민지'));
  hubs.owner = await computer(owner, `관리자 PC ${randomUUID().slice(0, 4)}`);
  hubs.member = await computer(member, `민지 PC ${randomUUID().slice(0, 4)}`);
  server = (await api.runnerDevice(owner, 'team 서버 러너', ['run', 'server'])).token;
  // 같은 DB에서 먼저 돈 파일이 남긴 일은 비우고 센다
  while ((await lease(server, true)) > 0);
});
after(() => {
  hubs.owner.link.close();
  hubs.member.link.close();
  return api.close();
});

describe('팀의 대화', () => {
  test('팀원은 자기 컴퓨터를 골라야 하고, 남의 컴퓨터는 쓰지 못한다', async () => {
    const none = await open(member, null);
    assert.deepEqual([none.status, none.json().reason], [422, 'team_needs_computer'], none.text);
    const other = await open(member, hubs.owner.id);
    assert.deepEqual([other.status, other.json().reason], [403, 'not_mine'], other.text);
    assert.equal((await open(owner, hubs.member.id)).status, 403, '관리자도 팀원의 컴퓨터는');
  });

  test('팀원의 일은 그 사람의 앱만 빌린다. 서버 러너 · 관리자의 앱은 보지 못한다', async () => {
    const mine = ok(await open(member, hubs.member.id), 201);
    assert.equal(mine.ownerId, memberId);
    assert.equal(await lease(server, true), 0, '서버 러너');
    assert.equal(await lease(hubs.owner.token, true), 0, '관리자의 앱');
    assert.equal(await lease(hubs.member.token), 0, '자기 로그인이 없으면 기다린다');
    assert.equal(await lease(server, true), 0, '앱에 로그인이 없어도 서버가 대신하지 않는다');
    const theirs = ok(await open(owner, hubs.owner.id), 201);
    assert.equal(theirs.ownerId, null);
    assert.equal(await lease(hubs.member.token, true), 1);
    assert.equal(await lease(hubs.owner.token, true), 1);
  });

  test('팀원의 화면도 변경 신호를 받는다. 신호에는 주제와 id뿐이고, 방문자 · 기기는 받지 못한다', async () => {
    const stop = new AbortController();
    const stream = (headers: Record<string, string>) =>
      fetch(`${api.baseUrl}/api/stream`, { headers, signal: stop.signal });
    assert.equal((await stream({})).status, 403, '방문자');
    assert.equal((await stream({ authorization: `Bearer ${server}` })).status, 403, '기기');
    const res = await stream({ cookie: member.header });
    assert.equal(res.status, 200);
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let text = '';
    const heard = async (found: string) => {
      while (!text.includes(found)) {
        const { value, done } = await reader.read();
        assert.equal(done, false, `끊겼다: ${text}`);
        text += decoder.decode(value, { stream: true });
      }
    };
    await heard(': 연결됨');
    const mine = ok(await open(member, hubs.member.id, '신호가 오는 말'), 201);
    await heard(JSON.stringify({ topic: 'task.chat.changed', id: mine.id }));
    for (const line of text.split('\n').filter((l) => l.startsWith('data: ')))
      assert.deepEqual(Object.keys(JSON.parse(line.slice(6))).sort(), ['id', 'topic']);
    stop.abort();
  });

  test('팀원을 내보내면 그 사람의 변경 신호는 바로 끝나고 다시 열리지 않는다. 다른 사람의 것은 그대로', async () => {
    const { user, id } = await api.joinMember(owner, '나갈 사람');
    const stream = (who: TestUser) =>
      fetch(`${api.baseUrl}/api/stream`, {
        headers: { cookie: who.header },
        signal: AbortSignal.timeout(20_000),
      });
    /** 찾는 글이 오면 true, 그 전에 서버가 연결을 끝내면 false */
    const heard = async (res: Response, wanted: string): Promise<boolean> => {
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const decoder = new TextDecoder();
      let text = '';
      while (!text.includes(wanted)) {
        const { value, done } = await reader.read();
        if (done) return false;
        text += decoder.decode(value, { stream: true });
      }
      await reader.cancel();
      return true;
    };
    const [leaving, staying] = [await stream(user), await stream(owner)];
    assert.deepEqual([leaving.status, staying.status], [200, 200]);
    ok(await post(`/api/members/${id}/remove`, owner));
    assert.equal(await heard(leaving, '오지 않는 글'), false);
    assert.equal((await stream(user)).status, 403);
    // 신호의 id는 내보낸 사람이다: 스트림이 이것으로 끊는다
    const removed = JSON.stringify({ topic: 'account.member.removed', id });
    assert.equal(await heard(staying, removed), true);
  });

  test('컴퓨터를 알리지 않은 앱은 아무 일도 받지 못하고, 알리면 묻고 있던 그 요청이 자기 일을 받는다', async () => {
    const waiting = ok(await open(owner, null, '서버가 할 일'), 201);
    const at = async (who: TestUser, name: string) => {
      const token = await TestHub.device(api, who, name);
      assert.equal(await lease(token, true), 0, `${name}: 서버 러너가 할 관리자의 일`);
      return token;
    };
    await at(owner, `새 관리자 PC ${randomUUID().slice(0, 4)}`);
    const name = `새 민지 PC ${randomUUID().slice(0, 4)}`;
    const token = await at(member, name);
    // 앱 안의 러너는 앱이 서버에 연결하기 전에 일부터 묻는다
    const asking = call(token, 'next_jobs', {
      tools: ['claude'],
      own_logins: ['claude'],
      wait_seconds: 20,
      limit: 1,
    });
    const link = await TestHub.ready(api, token, { name });
    const hub = (ok(await api.get('/api/hubs', member)).hubs as Json[]).find(
      (h) => h.name === name,
    );
    const mine = ok(await open(member, String(hub?.id)), 201);
    const got = await asking;
    assert.deepEqual(
      (got.jobs as Json[]).map((j) => j.task.payload?.chat?.chatId),
      [mine.id],
      JSON.stringify(got),
    );
    link.close();
    const left = await call(server, 'next_jobs', {
      tools: ['claude'],
      own_logins: ['claude'],
      wait_seconds: 0,
      limit: 10,
    });
    assert.ok(
      (left.jobs as Json[]).some((j) => j.task.payload?.chat?.chatId === waiting.id),
      '관리자의 일은 서버 러너가',
    );
  });

  test('팀원의 앱에는 관리자의 AI 로그인을 받는 도구가 없다', async () => {
    const got = await call(hubs.member.token, 'ai_login', { tool: 'claude' });
    assert.equal(got.error?.code, 'forbidden', JSON.stringify(got));
  });

  test('서로의 대화를 읽지만 말하기 · 이름 · 멈춤 · 휴지통은 주인만 (403 not_mine)', async () => {
    const chats = {
      member: ok(await open(member, hubs.member.id), 201),
      owner: ok(await open(owner, hubs.owner.id), 201),
    };
    for (const [who, chat] of [
      [member, chats.owner],
      [owner, chats.member],
    ] as const) {
      ok(await api.get(`/api/chats/${chat.id}`, who));
      const list = ok(await api.get('/api/chats', who)).chats as Json[];
      assert.ok(list.some((c) => c.id === chat.id));
      const tries = [
        await post(`/api/chats/${chat.id}/messages`, who, {
          requestId: randomUUID(),
          version: chat.version,
          message: '이것도',
        }),
        await api.request('PATCH', `/api/chats/${chat.id}`, who, {
          version: chat.version,
          title: '바꿈',
        }),
        await post(`/api/chats/${chat.id}/pause`, who, { version: chat.version }),
        await post(`/api/chats/${chat.id}/trash`, who, { version: chat.version }),
      ];
      assert.deepEqual(
        tries.map((r) => [r.status, r.json().reason]),
        tries.map(() => [403, 'not_mine']),
        tries.map((r) => r.text).join('\n'),
      );
    }
  });

  test('휴지통에는 자기가 버린 대화만 보이고, 거기서 되살린다', async () => {
    const chat = ok(await open(member, hubs.member.id), 201);
    ok(await post(`/api/chats/${chat.id}/trash`, member, { version: chat.version }));
    const trashed = async (who: TestUser): Promise<Json | undefined> =>
      (ok(await api.get('/api/chats/trash', who)).chats as Json[]).find((c) => c.id === chat.id);
    const line = await trashed(member);
    assert.ok(line);
    assert.equal(await trashed(owner), undefined);
    ok(await post(`/api/chats/${chat.id}/restore`, member, { version: line.version }));
    assert.equal(await trashed(member), undefined);
  });
});

describe('팀의 세션 · 컴퓨터', () => {
  test('올린 사람이 주인으로 보이고, 모두가 목록과 내용을 읽는다', async () => {
    const [a, b] = [randomUUID(), randomUUID()];
    assert.ok(!(await push(hubs.owner.token, a, '/w/admin')).error);
    assert.ok(!(await push(hubs.member.token, b, '/w/minji')).error);
    for (const who of [owner, member]) {
      const list = ok(await api.get('/api/sessions', who)).sessions as Json[];
      const ownerOf = (cwd: string) => list.find((s) => s.cwd === cwd);
      assert.equal(ownerOf('/w/admin')?.ownerId, null);
      assert.equal(ownerOf('/w/minji')?.ownerId, memberId);
      for (const s of [ownerOf('/w/admin'), ownerOf('/w/minji')])
        ok(await api.get(`/api/sessions/${s?.id}`, who));
    }
    // 첫 초대 앞의 확인에 쓰는 폴더 목록은 관리자만
    assert.equal((await api.get('/api/sessions/folders', member)).status, 403);
    const { sessions, folders } = ok(await api.get('/api/sessions/folders', owner));
    assert.ok(sessions >= 2);
    assert.ok((folders as Json[]).some((f) => f.cwd === '/w/minji' && f.sessions === 1));
  });

  test('팀원에게는 자기 컴퓨터만 보이고, 권한 · 이름 · 멈춤 · 파일은 주인만', async () => {
    const list = ok(await api.get('/api/hubs', member));
    const ownerOf = (rows: Json[], id: string) => rows.find((h) => h.id === id)?.ownerId;
    assert.equal(ownerOf(list.hubs, hubs.member.id), memberId);
    assert.equal(ownerOf(list.hubs, hubs.owner.id), undefined);
    assert.equal(ownerOf(list.others, hubs.owner.id), null);
    const grant = { hand: 'files', target: '/Users/me', mode: 'write' };
    for (const [who, id] of [
      [member, hubs.owner.id],
      [owner, hubs.member.id],
    ] as const) {
      const tries = [
        await post(`/api/hubs/${id}/grants`, who, grant),
        await post(`/api/hubs/${id}/pause`, who, { paused: true }),
        await api.get(`/api/hubs/${id}/tree?dir=/Users/me`, who),
        await api.get(`/api/hubs/${id}/folders`, who),
      ];
      assert.deepEqual(
        tries.map((r) => r.status),
        [403, 403, 403, 403],
        tries.map((r) => r.text).join('\n'),
      );
    }
    ok(await post(`/api/hubs/${hubs.member.id}/grants`, member, grant), 201);
  });
});
