import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';
import { ScheduleJob } from '../schedule/schedule.job';

// 자동화 1단계 (2026-12-31, docs/허브.md 8r장): 컴퓨터에서 하는 스케줄이 켜지면 한 번만 돌고, 결과가 차례마다 남고,
// 멈춰 둔 보내기의 끝은 앱에서 사람이 누른 것만 받는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const NAME = '자동화 노트북';
let api: ApiClient;
let owner: TestUser;
let db: Database;
let job: ScheduleJob;
let worker: OutboxWorker;
let hub: TestHub;
let hubId: string;
let app: string;
let memberApp: string;
let memberHub: TestHub;
let memberHubId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(as: string, name: string, args: Json = {}): Promise<Json> {
  const json = (await api.mcp(as, 'tools/call', { name, arguments: args })).json() as Json;
  return json.result ?? json;
}

async function done(as: string, name: string, args: Json = {}): Promise<Json> {
  const result = await call(as, name, args);
  assert.ok(result.structuredContent && !result.isError, JSON.stringify(result));
  return result.structuredContent;
}

const DAILY = {
  title: '업무 일지',
  enabled: true,
  mode: 'daily',
  atTime: '09:30',
  timeZone: 'Asia/Seoul',
  instruction: '업무 일지를 쓴다',
  dailyMax: 3,
};
const create = (body: Json) =>
  api.request('POST', '/api/schedules', owner, { requestId: randomUUID(), ...DAILY, ...body });
const make = async (body: Json = {}) => ok(await create({ targetHubId: hubId, ...body }), 201);
const runsOf = async (id: string): Promise<Json[]> =>
  ok(await api.get(`/api/schedules/${id}/runs`, owner)).runs;
const rowOf = async (id: string): Promise<Json> =>
  (ok(await api.get('/api/schedules', owner)).schedules as Json[]).find((s) => s.id === id) as Json;
const makeDue = (id: string, minutesAgo = 1) => db.sql`
  UPDATE task.schedules SET next_run_at = now() - make_interval(mins => ${minutesAgo})
  WHERE id = ${id}`;
/** 앱이 마지막으로 일을 물은 때 */
const seen = (minutesAgo: number) => db.sql`
  UPDATE task.runners SET last_seen_at = now() - make_interval(mins => ${minutesAgo})
  WHERE hub_id = ${hubId}`;
const poll = () => done(app, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });

async function lease(scheduleId: string): Promise<Json> {
  const { chatId } = await rowOf(scheduleId);
  const { jobs } = await poll();
  const mine = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId);
  assert.ok(mine, '그 컴퓨터의 일로 왔다');
  return mine;
}

const finish = async (leased: Json, text = '3건을 올렸어요') => {
  await done(app, 'submit_result', {
    task_id: leased.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};

/** 이 대화의 알림 종류들 */
const noticesOf = async (leased: Json): Promise<string[]> => {
  const chatId = leased.task.payload.chat.chatId;
  const rows = await db.sql<{ kind: string }[]>`
    SELECT kind FROM platform.notifications WHERE link = ${`/admin/chats/${chatId}`} ORDER BY id`;
  return rows.map((r) => r.kind);
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  db = api.service(Database);
  job = api.service(ScheduleJob);
  worker = api.service(OutboxWorker);
  const key = { token: `sk-ant-oat01-${randomUUID()}` };
  ok(await api.request('PUT', '/api/ai/claude/token', owner, key));
  const { user: member } = await api.joinMember(owner, '자동화 보는 팀원');
  app = await TestHub.device(api, owner, NAME);
  hub = await TestHub.ready(api, app, { name: NAME });
  memberApp = await TestHub.device(api, member, '팀원의 자동화 노트북');
  memberHub = await TestHub.ready(api, memberApp, { name: '팀원의 자동화 노트북' });
  const hubs = ok(await api.get('/api/hubs', owner)).hubs as Json[];
  hubId = hubs.find((h) => h.name === NAME)?.id;
  memberHubId = hubs.find((h) => h.name === '팀원의 자동화 노트북')?.id;
  await poll();
});

beforeEach(async () => {
  await db.sql`UPDATE task.schedules SET enabled = false, next_run_at = NULL, late_from = NULL`;
  await seen(0);
});

after(async () => {
  await db.sql`UPDATE task.schedules SET enabled = false, next_run_at = NULL, late_from = NULL`;
  hub.close();
  memberHub.close();
  await api.close();
});

describe('컴퓨터에서 하는 스케줄 (8r장)', () => {
  test('내 컴퓨터만 고른다: 없는 컴퓨터 · 팀원의 컴퓨터는 거절', async () => {
    for (const id of [randomUUID(), memberHubId])
      assert.equal((await create({ targetHubId: id })).status, 422);
    const made = await make({ graceMinutes: 30 });
    assert.deepEqual([made.targetHubId, made.graceMinutes, made.destination], [hubId, 30, 'chat']);
    assert.equal((await create({ targetHubId: hubId, destination: 'task' })).status, 422);
  });

  test('꺼져 있으면 기다리다가 켜지면 한 번만 그 컴퓨터의 일로 돈다', async () => {
    const { id } = await make();
    await makeDue(id, 90);
    await seen(5);
    await job.run();
    const waiting = await rowOf(id);
    assert.ok(waiting.lateFrom, '미룬 차례의 본래 시각');
    assert.equal(waiting.chatId, null, '아직 돌지 않았다');

    await seen(0);
    await makeDue(id);
    await job.run();
    await job.run();
    const leased = await lease(id);
    assert.equal(leased.task.payload.chat.targetHubId, hubId);
    assert.equal(leased.task.payload.chat.turn, 1, '한 번만');
    await finish(leased);
    const [run, ...more] = await runsOf(id);
    assert.equal(more.length, 0);
    assert.deepEqual(
      [run?.outcome, run?.note, run?.slot],
      ['done', '3건을 올렸어요', waiting.lateFrom],
    );
    assert.ok((await noticesOf(leased)).includes('task.chat.answered'));
  });

  test('다음 차례가 올 때까지 꺼져 있었으면 건너뛰고 까닭을 남긴다', async () => {
    const { id } = await make({ graceMinutes: 30 });
    await makeDue(id, 40);
    await seen(50);
    await job.run();
    const row = await rowOf(id);
    assert.ok(new Date(row.nextRunAt) > new Date(), '다음 차례로 넘어갔다');
    const [run] = await runsOf(id);
    assert.deepEqual(
      [run?.outcome, run?.note, run?.taskId],
      ['skipped', '컴퓨터가 꺼져 있었어요', null],
    );
  });

  test('새것이 없었으면 조용히 넘어간다: 답이 왔다고 알리지 않는다', async () => {
    const { id } = await make();
    await makeDue(id);
    await job.run();
    const leased = await lease(id);
    const said = { outcome: 'nothing', note: '새 쪽지가 없었어요' };
    assert.deepEqual(await done(leased.run_token, 'run_result', said), { outcome: 'nothing' });
    await finish(leased, '새것이 없어요');
    const runs = await runsOf(id);
    assert.deepEqual(
      runs.map((r) => [r.outcome, r.note]),
      [['nothing', '새 쪽지가 없었어요']],
    );
    assert.deepEqual(await noticesOf(leased), []);
  });

  test('멈춰 둔 보내기의 끝은 앱에서 누른 것만: Moda가 끝났다고 바꾸지 못하고, 누르기는 한 번만', async () => {
    const { id } = await make();
    await makeDue(id);
    await job.run();
    const leased = await lease(id);
    const press = (as: string, outcome: string) =>
      call(as, 'run_held', { task_id: leased.task.id, outcome, note: '"올리기" 누르기' });
    assert.equal(
      (await press(app, 'done')).structuredContent.outcome,
      null,
      '멈춰 둔 것이 없으면 받지 않는다',
    );
    assert.ok((await press(memberApp, 'held')).isError, '팀원의 앱');
    assert.ok((await press(leased.run_token, 'held')).isError, 'Moda는 부르지 못한다');
    assert.equal((await press(app, 'held')).structuredContent.outcome, 'held');
    await press(app, 'held');
    const told = await done(leased.run_token, 'run_result', { outcome: 'done', note: '보냈어요' });
    assert.equal(told.outcome, 'held');
    await finish(leased, '보내기 직전에 멈춰 두었어요');
    assert.deepEqual(await noticesOf(leased), ['task.schedule.held'], '한 번만 알린다');
    assert.equal((await runsOf(id))[0]?.outcome, 'held');

    await press(app, 'done');
    await press(app, 'skipped');
    const rows = await db.sql<{ outcome: string }[]>`
      SELECT outcome FROM task.schedule_runs WHERE schedule_id = ${id} ORDER BY id`;
    assert.deepEqual(
      rows.map((r) => r.outcome),
      ['held', 'done'],
    );
    assert.equal((await runsOf(id)).length, 1, '차례마다 마지막 결과 하나');
    await assert.rejects(db.sql`DELETE FROM task.schedule_runs WHERE schedule_id = ${id}`);
  });

  test('스케줄이 맡기지 않은 회차는 결과를 남기지 못한다', async () => {
    const body = { requestId: randomUUID(), message: '안녕', target: hubId };
    const chat = ok(await api.request('POST', '/api/chats', owner, body), 201);
    const { jobs } = await poll();
    const leased = (jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chat.id) as Json;
    const result = await call(leased.run_token, 'run_result', { outcome: 'done', note: '끝' });
    assert.equal(result.isError, true);
    const held = { task_id: leased.task.id, outcome: 'held' };
    assert.equal((await done(app, 'run_held', held)).outcome, null);
    await finish(leased);
  });

  test('화면이 잠겨 있어 못 한 것은 보내기와 다른 말로 알린다', async () => {
    const { id } = await make();
    await makeDue(id);
    await job.run();
    const leased = await lease(id);
    const note = '화면이 잠겨 있어 기다려요';
    const held = { task_id: leased.task.id, outcome: 'held', note, locked: true };
    assert.equal((await done(app, 'run_held', held)).outcome, 'held');
    const [told] = await db.sql<{ title: string }[]>`
      SELECT title FROM platform.notifications
      WHERE link = ${`/admin/chats/${leased.task.payload.chat.chatId}`}`;
    assert.match(told?.title ?? '', /^컴퓨터 화면이 잠겨 있어 기다려요/);
    await finish(leased);
  });

  test('앱의 목록: 그 컴퓨터의 것만, 지금 한 번 · 끄기 · 켜기. 팀원의 앱에는 없다', async () => {
    const { id } = await make({ title: '앱에서 보는 자동화' });
    const elsewhere = ok(await create({ title: '서버의 자동화' }), 201);
    const all = async () => (await done(app, 'schedules_here')).schedules as Json[];
    const mine = async () => (await all()).find((s) => s.schedule_id === id) as Json;
    assert.ok(!(await all()).some((s) => s.schedule_id === elsewhere.id));
    assert.ok((await call(memberApp, 'schedules_here')).isError, '팀원의 앱에는 도구가 없다');

    const act = async (action: string, as = app) =>
      call(as, 'schedule_act', { schedule_id: id, version: (await mine()).version, action });
    assert.ok((await act('off', memberApp)).isError);
    await act('off');
    assert.deepEqual([(await mine()).enabled, (await mine()).next_run_at], [false, null]);
    await act('on');
    assert.ok((await mine()).next_run_at);
    assert.ok(!(await act('run')).isError);
    assert.equal((await mine()).doing, 'queued');
    const leased = await lease(id);
    assert.equal((await mine()).doing, 'running');
    await finish(leased);
    const after = await mine();
    assert.deepEqual([after.doing, after.runs[0].outcome], [null, 'done']);
    const other = { schedule_id: elsewhere.id, version: elsewhere.version, action: 'off' };
    assert.ok((await call(app, 'schedule_act', other)).isError, '다른 곳의 스케줄');
  });

  test('앱은 이 컴퓨터에서 하는 스케줄의 대화에 이어서 말한다. 다른 대화에는 못 한다', async () => {
    const { id } = await make();
    await makeDue(id);
    await job.run();
    const leased = await lease(id);
    await finish(leased);
    const say = (chat_id: string) =>
      call(app, 'ask_agent', { request_id: randomUUID(), chat_id, message: '이어서 해 주세요' });
    const { chatId } = leased.task.payload.chat;
    const said = await say(chatId);
    assert.ok(!said.isError && !said.error, JSON.stringify(said));
    const again = await lease(id);
    assert.notEqual(again.task.id, leased.task.id);
    await finish(again);
    const web = { requestId: randomUUID(), message: '웹에서 연 대화', targetHubId: hubId };
    const opened = await api.request('POST', '/api/chats', owner, web);
    const other = opened.json() as Json;
    assert.ok(opened.status < 300, opened.text);
    const refused = await say(other.id ?? other.chat?.id);
    assert.ok(refused.isError || refused.error, '관리자가 웹에서 연 대화');
  });

  test('실행 기록은 관리자만 본다', async () => {
    const { id } = await make();
    assert.equal((await api.get(`/api/schedules/${id}/runs`)).status, 403);
    assert.equal((await api.get(`/api/schedules/${randomUUID()}/runs`, owner)).status, 404);
  });
});
