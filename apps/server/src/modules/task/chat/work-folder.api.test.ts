import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 화면과 코드를 한 작업에서 (docs/허브.md 5d-11장, MCP work_in_folder): 화면에서 시작한 회차를 허락받은 폴더로 옮긴다.
// 같은 회차가 대기열로 돌아가 같은 CLI 세션으로 이어지고, 저장소면 사본이 준비된 뒤에 빌려 간다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const SHOP = '/Users/me/work/shop';
const NOTES = '/Users/me/work/notes';

let api: ApiClient;
let owner: TestUser;
let db: Database;
let hub: TestHub;
let hubId: string;
let app: string;
let ticking: NodeJS.Timeout;
const ticks = new Set<Promise<unknown>>();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const { result } = res.json() as Json;
  assert.ok(result, res.text);
  return result.isError
    ? { failed: JSON.parse(result.content[0]?.text ?? '{}') }
    : result.structuredContent;
}

async function lease(chatId: string, tries = 80): Promise<Json> {
  for (let i = 0; i < tries; i += 1) {
    const args = { tools: ['claude'], wait_seconds: 0, limit: 10 };
    const { jobs } = await tool(app, 'next_jobs', args);
    const job = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId);
    if (job) return job;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('회차를 빌리지 못했다');
}

/** 앱의 새 작업: 폴더도 종류도 고르지 않고 시작한다 */
async function start(message = '주문 엑셀이 안 받아져. 고쳐 줘'): Promise<Json> {
  const ask = { request_id: randomUUID(), message, kind: 'desktop' };
  const chat = await tool(app, 'ask_agent', ask);
  assert.ok(chat.id, JSON.stringify(chat));
  return lease(chat.id);
}

/** 앱이 폴더마다 사본을 만들 수 없는 까닭을 답한다 (null이면 만들 수 있다) */
async function answerLooks(reasons: Record<string, string | null>, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    const { id, data } = await hub.next('repo.look');
    const reason = reasons[data.path] ?? null;
    hub.send('repo.state', {
      re: id,
      git: reason === null,
      reason,
      branch: reason === null ? 'main' : null,
      branches: [],
      changed: 0,
      ahead: 0,
    });
  }
}

const enter = (job: Json, args: Json) =>
  tool(String(job.run_token), 'work_in_folder', {
    found: '엑셀 버튼을 누르면 "date is undefined" 오류가 난다',
    ...args,
  });
const report = (job: Json, more: Json = {}) =>
  tool(app, 'report_progress', { task_id: job.task.id, run_id: job.run_id, events: [], ...more });
const chatOf = async (job: Json): Promise<Json> =>
  ok(await api.get(`/api/chats/${job.task.payload.chat.chatId}`, owner)).chat;
const kindOf = async (job: Json) =>
  (await db.sql`SELECT kind FROM task.chats WHERE id = ${job.task.payload.chat.chatId}`)[0]?.kind;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  await api.useSiteUrl(owner);
  app = await TestHub.device(api, owner, '한 작업 노트북');
  hub = await TestHub.ready(api, app, { name: '한 작업 노트북', takes: true });
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '한 작업 노트북')?.id;
  const worker = api.service(OutboxWorker);
  ticking = setInterval(() => {
    const tick = worker.tick().finally(() => ticks.delete(tick));
    ticks.add(tick);
  }, 50);
  for (const [target, mode] of [
    [SHOP, 'write'],
    [NOTES, 'write'],
    ['/Users/me/look', 'read'],
  ])
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'files',
        target,
        mode,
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

describe('화면에서 하던 회차를 폴더로 (work_in_folder)', () => {
  test('폴더 없이 부르면 쓰기를 허락한 폴더만 알려 주고 옮기지 않는다', async () => {
    const job = await start();
    const asked = enter(job, { found: undefined });
    await answerLooks({ [NOTES]: 'not_a_repo' }, 2);
    const got = await asked;
    assert.equal(got.moved, false);
    assert.equal(got.whole, false);
    const byPath = [...got.folders].sort((a: Json, b: Json) => a.path.localeCompare(b.path));
    assert.deepEqual(byPath, [
      { path: NOTES, copy: false, reason: 'not_a_repo' },
      { path: SHOP, copy: true, reason: null },
    ]);
    assert.equal((await report(job)).over, false, '계속 일한다');
    assert.equal(await kindOf(job), 'desktop');
  });

  test('저장소면 사본이 준비된 뒤 같은 회차를 같은 CLI 세션으로 이어 빌린다', async () => {
    const job = await start();
    await report(job, { cli_session: 'screen-1' });
    const asked = enter(job, { folder: SHOP });
    await answerLooks({}, 1);
    const got = await asked;
    assert.equal(got.moved, true, JSON.stringify(got));
    assert.match(got.branch, /^moida\//);
    const told = await report(job);
    assert.equal(told.over, true, '앞 실행은 여기서 끝난다');

    const { data } = await hub.next('workspace.make');
    assert.equal(data.source, SHOP);
    const args = { tools: ['claude'], wait_seconds: 0, limit: 10 };
    assert.deepEqual((await tool(app, 'next_jobs', args)).jobs, [], '사본을 만드는 중');
    const path = '/Users/me/Moida/shop/ab12';
    hub.send('workspace.state', {
      workspaceId: data.workspaceId,
      re: null,
      state: 'ready',
      path,
      base: 'a'.repeat(40),
      error: null,
      refused: null,
    });
    const next = await lease(job.task.payload.chat.chatId);
    assert.equal(next.task.id, job.task.id, '새 회차가 아니라 같은 회차');
    const { chat } = next.task.payload;
    assert.equal(chat.workDir, path);
    assert.deepEqual(chat.copy, { source: SHOP, branch: got.branch });
    assert.match(chat.entered.found, /date is undefined/);
    assert.equal(next.run.resume?.cli_session, 'screen-1');
    assert.equal((await chatOf(job)).workDir, SHOP);
    assert.equal(await kindOf(job), 'code');

    const again = await enter(next, { folder: NOTES });
    assert.equal(again.failed?.reason, 'folder_set', '한 작업에 폴더는 하나');
  });

  test('저장소가 아닌 폴더는 그 폴더에서 바로 잇는다', async () => {
    const job = await start();
    const asked = enter(job, { folder: NOTES });
    await answerLooks({ [NOTES]: 'not_a_repo' }, 1);
    assert.deepEqual(await asked, { moved: true, folder: NOTES, branch: null });
    const next = await lease(job.task.payload.chat.chatId);
    assert.equal(next.task.payload.chat.workDir, NOTES);
    assert.equal(next.task.payload.chat.copy, undefined);
  });

  test('허락하지 않은 폴더 · 저장소 안쪽 폴더 · 사본을 못 만드는 저장소는 옮기지 않는다', async () => {
    const job = await start();
    const why = (got: Json) => got.failed?.reason ?? got;
    assert.equal(why(await enter(job, { folder: '/Users/me/look/a' })), 'work_dir_not_granted');
    assert.equal(why(await enter(job, { folder: '/etc' })), 'work_dir_not_granted');
    for (const reason of ['subfolder', 'submodules', 'no_folder']) {
      const asked = enter(job, { folder: SHOP });
      await answerLooks({ [SHOP]: reason }, 1);
      assert.equal(why(await asked), reason);
    }
    assert.ok((await enter(job, { folder: SHOP, found: '' })).failed, '알아낸 것을 적어야 한다');
    assert.equal((await report(job)).over, false);
    assert.equal((await chatOf(job)).workDir, null);

    // 사람이 원본을 고치라고 했으면 사본 없이
    const direct = enter(job, { folder: SHOP, direct: true });
    await answerLooks({ [SHOP]: 'submodules' }, 1);
    assert.deepEqual(await direct, { moved: true, folder: SHOP, branch: null });
  });
});
