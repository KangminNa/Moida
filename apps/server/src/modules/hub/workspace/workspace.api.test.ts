import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, mock, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';
import { HubRelay } from '../link/hub-relay';
import { WorkspaceService } from './workspace.service';

// 작업 공간 (O2 2026-12-22, docs/허브.md 5n): 새 대화가 copy를 청하면 그 컴퓨터의 앱이 저장소 사본을 만들고,
// 준비될 때까지 일을 빌려주지 않는다. 지우기는 앱이 거절하면(커밋하지 않은 파일) 409로 까닭을 알린다. 관리자만

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const BASE = 'a'.repeat(40);
const SOURCE = '/Users/me/code/app';

let api: ApiClient;
let owner: TestUser;
let hub: TestHub;
let hubId: string;
let runner: string;
let ticking: NodeJS.Timeout;
/** 아직 도는 처리. 닫기 전에 끝나기를 기다린다 (닫은 뒤의 쓰기는 CONNECTION_ENDED) */
const ticks = new Set<Promise<unknown>>();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const post = (path: string, body: Json = {}, who: TestUser = owner, headers = {}) =>
  api.request('POST', path, who, body, headers);

const open = (body: Json) =>
  post('/api/chats', { requestId: randomUUID(), message: '고쳐 줘', target: hubId, ...body });

const lease = async (): Promise<Json[]> => {
  const args = { tools: ['claude'], wait_seconds: 0, limit: 10 };
  const res = await api.mcp(runner, 'tools/call', { name: 'next_jobs', arguments: args });
  const { result } = res.json() as Json;
  assert.ok(result && !result.isError, res.text);
  return result.structuredContent.jobs;
};

/** 앱이 만들었다고 답한다 */
const made = async (path: string): Promise<Json> => {
  const { data } = await hub.next('workspace.make');
  hub.send('workspace.state', {
    workspaceId: data.workspaceId,
    re: null,
    state: 'ready',
    path,
    base: BASE,
    error: null,
    refused: null,
  });
  return data;
};

async function until<T>(
  read: () => Promise<T | null | undefined | false>,
  what: string,
): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const got = await read();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`${what}이(가) 되지 않았다`);
}

const chatOf = async (id: string): Promise<Json> =>
  ok(await api.get(`/api/chats/${id}`, owner)).chat;
const copyOf = async (id: string): Promise<Json> =>
  ok(await api.get(`/api/workspaces/${id}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const token = await TestHub.device(api, owner, 'copy 노트북');
  hub = await TestHub.ready(api, token, { name: '사본 노트북' });
  runner = token;
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '사본 노트북')?.id;
  assert.ok(hubId);
  // 이벤트(outbox)를 worker처럼 계속 처리한다
  const worker = api.service(OutboxWorker);
  ticking = setInterval(() => {
    const tick = worker.tick().finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  ok(
    await post(`/api/hubs/${hubId}/grants`, {
      hand: 'files',
      target: '/Users/me/code',
      mode: 'write',
    }),
    201,
  );
});

after(async () => {
  clearInterval(ticking);
  hub.close();
  await Promise.all(ticks);
  return api.close();
});

describe('작업 공간 (copy, api/workspaces)', () => {
  test('방문자 · write 기기는 읽지도 지우지도 못한다', async () => {
    const device = { authorization: `Bearer ${await api.writeDevice(owner, 'copy write 기기')}` };
    const visitor = TestUser.visitor;
    for (const headers of [{}, device]) {
      const one = `/api/workspaces/${randomUUID()}`;
      const get = (path: string) => api.request('GET', path, visitor, undefined, headers);
      const seen = [
        await get(`/api/hubs/${hubId}/repo?path=${SOURCE}`),
        await get(`/api/hubs/${hubId}/workspaces`),
        await get(one),
        await post(`${one}/retry`, {}, visitor, headers),
        await post(`${one}/remove`, {}, visitor, headers),
      ];
      for (const res of seen) assert.ok([401, 403].includes(res.status), res.text);
    }
  });

  test('저장소 보기: 앱에 묻고 그대로 보여 준다. 권한 밖 폴더는 422', async () => {
    const asking = api.get(`/api/hubs/${hubId}/repo?path=${SOURCE}`, owner);
    const look = await hub.next('repo.look');
    assert.deepEqual(look.data, { path: SOURCE, base: null });
    hub.send('repo.state', {
      re: look.id,
      git: true,
      reason: null,
      branch: 'main',
      branches: ['main', 'dev'],
      changed: 2,
      ahead: 0,
    });
    assert.deepEqual(ok(await asking), {
      path: SOURCE,
      git: true,
      reason: null,
      branch: 'main',
      branches: ['main', 'dev'],
      changed: 2,
      same: null,
    });
    const other = await api.get(`/api/hubs/${hubId}/repo?path=/etc`, owner);
    assert.equal(other.json().reason, 'work_dir_not_granted', other.text);
  });

  test('폴더 없는 사본 · 틀린 브랜치 이름은 422', async () => {
    assert.equal((await open({ copy: {} })).json().reason, 'copy_needs_dir');
    for (const branch of ['-x', 'a..b', 'a b', 'x.lock', '/a', 'a/'])
      assert.equal(
        (await open({ workDir: SOURCE, copy: { branch } })).json().reason,
        'branch_invalid',
        branch,
      );
  });

  test('준비될 때까지 빌려주지 않고, 준비되면 사본 폴더로 빌려준다', async () => {
    const body = { requestId: randomUUID(), workDir: SOURCE, copy: { from: 'dev' } };
    const chat = ok(await open(body), 201);
    assert.equal(chat.workDir, SOURCE);
    assert.equal(chat.copy.ready, false);
    assert.match(chat.copy.branch, /^moida\/\d{4}-[0-9a-f]{4}$/);
    assert.equal(ok(await open(body), 201).copy.id, chat.copy.id, '같은 요청은 사본 하나');
    const { data } = await hub.next('workspace.make');
    assert.deepEqual(data, {
      workspaceId: chat.copy.id,
      source: SOURCE,
      branch: chat.copy.branch,
      from: 'dev',
    });
    assert.deepEqual(await lease(), [], '만드는 중에는 빌려주지 않는다');
    const path = '/Users/me/Moida/app/ab12';
    hub.send('workspace.state', {
      workspaceId: chat.copy.id,
      re: null,
      state: 'ready',
      path,
      base: BASE,
      error: null,
      refused: null,
    });
    const [job] = await until(async () => {
      const jobs = await lease();
      return jobs.length > 0 && jobs;
    }, '빌리기');
    assert.equal(job?.task.payload.chat.workDir, path);
    assert.deepEqual(job?.task.payload.chat.copy, { source: SOURCE, branch: chat.copy.branch });

    // 도는 중에는 지우지 못한다
    const busy = await post(`/api/workspaces/${chat.copy.id}/remove`);
    assert.deepEqual([busy.status, busy.json().reason], [409, 'workspace_busy']);
    ok(await post(`/api/chats/${chat.id}/stop`, { version: (await chatOf(chat.id)).version }));

    // 앱이 거절하면 409와 까닭, 사본은 그대로
    const refusing = post(`/api/workspaces/${chat.copy.id}/remove`);
    const ask = await hub.next('workspace.remove');
    assert.equal(ask.data.path, path);
    assert.equal(ask.data.confirm, false);
    const answer = { workspaceId: chat.copy.id, re: ask.id, path, base: BASE, error: null };
    hub.send('workspace.state', {
      ...answer,
      state: 'ready',
      refused: { code: 'dirty', files: ['a.ts'], count: 1 },
    });
    const no = await refusing;
    assert.deepEqual([no.status, no.json().reason], [409, 'workspace_dirty'], no.text);
    assert.match(String(no.json().message), /a\.ts/);

    // 확인하고 지우면 목록에서 빠지고, 대화는 다시 기다린다
    const removing = post(`/api/workspaces/${chat.copy.id}/remove`, { confirm: true });
    const again = await hub.next('workspace.remove');
    assert.equal(again.data.confirm, true);
    hub.send('workspace.state', { ...answer, re: again.id, state: 'removed', refused: null });
    assert.equal(ok(await removing).state, 'removed');
    const { workspaces } = ok(await api.get(`/api/hubs/${hubId}/workspaces`, owner));
    assert.ok(!(workspaces as Json[]).some((w) => w.id === chat.copy.id));
    await until(async () => !(await chatOf(chat.id)).copy.ready, '사본 없음');

    // 다시 만들기: 같은 브랜치로
    ok(await post(`/api/workspaces/${chat.copy.id}/retry`));
    assert.equal((await made(path)).branch, chat.copy.branch);
    await until(async () => (await chatOf(chat.id)).copy.ready, '다시 준비');
  });

  test('실패하면 까닭을 보이고, 원본에서 하기를 고르면 기다리던 일이 원본에서 시작한다', async () => {
    const chat = ok(await open({ workDir: SOURCE, copy: {} }), 201);
    await hub.next('workspace.make');
    hub.send('workspace.state', {
      workspaceId: chat.copy.id,
      re: null,
      state: 'failed',
      path: null,
      base: null,
      error: '디스크에 자리가 없어요',
      refused: null,
    });
    const failed = await until(async () => {
      const w = await copyOf(chat.copy.id);
      return w.state === 'failed' && w;
    }, '실패');
    assert.equal(failed.error, '디스크에 자리가 없어요');
    assert.deepEqual(await lease(), [], '몰래 원본으로 바꾸지 않는다');
    const now = await chatOf(chat.id);
    const back = ok(
      await api.request('PATCH', `/api/chats/${chat.id}`, owner, {
        version: now.version,
        workDir: SOURCE,
      }),
    );
    assert.equal(back.copy, null);
    const [job] = await lease();
    assert.equal(job?.task.payload.chat.workDir, SOURCE);
    assert.equal(job?.task.payload.chat.copy, undefined);
    ok(await post(`/api/chats/${chat.id}/stop`, { version: back.version }));
  });

  test('앱이 꺼져 있으면 지우기는 409 offline, 다시 붙으면 만들기를 받는다', async () => {
    hub.close();
    await hub.closed();
    const chat = await until(async () => {
      const res = await api.get(`/api/hubs/${hubId}/repo?path=${SOURCE}`, owner);
      return (
        res.status === 409 &&
        ok(await open({ workDir: SOURCE, copy: { branch: 'fix/로그인' } }), 201)
      );
    }, '끊김');
    const off = await post(`/api/workspaces/${chat.copy.id}/remove`);
    // 이벤트가 아직이면 404, 만든 뒤면 offline
    assert.ok([404, 409].includes(off.status), off.text);
    await until(
      async () => (await api.get(`/api/workspaces/${chat.copy.id}`, owner)).status === 200,
      '줄',
    );
    hub = await TestHub.ready(api, runner, { name: '사본 노트북' });
    assert.equal((await made('/Users/me/Moida/app/cd34')).branch, 'fix/로그인');
    await until(async () => (await chatOf(chat.id)).copy.ready, '준비');
  });

  test('알리지 못했으면 만들기도 되돌려, 이벤트가 다시 올 때 처음부터 한다', async () => {
    hub.close();
    await hub.closed();
    const [chat] = await api.service(Database)
      .sql`SELECT space_id, chat_id FROM hub.workspaces LIMIT 1`;
    const ask = {
      id: randomUUID(),
      hubId,
      chatId: String(chat?.chat_id),
      source: SOURCE,
      from: null,
      branch: 'fix/알림',
      fetch: false,
      repo: null,
      taskId: null,
      parentId: null,
    };
    const relay = api.service(HubRelay);
    const call = mock.method(relay, 'call', async () => {
      throw new Error('에이전트가 꺼졌다');
    });
    const make = () => api.service(WorkspaceService).make(String(chat?.space_id), ask);
    await assert.rejects(make());
    call.mock.mockImplementation((async () => {}) as never);
    const before = call.mock.callCount();
    await make();
    assert.equal(call.mock.callCount(), before + 1, '두 번째에 알린다');
    call.mock.restore();
    hub = await TestHub.ready(api, runner, { name: '사본 노트북' });
  });
});
