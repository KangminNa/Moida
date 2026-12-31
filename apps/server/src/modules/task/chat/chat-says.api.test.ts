import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { AgentActor, Database, OutboxWorker } from '../../platform';
import { TaskQuery } from '../task/task.query';

// 이어서 말하기 (2026-12-29, docs/허브.md 5g-2장): 일하는 중에 보낸 말은 도는 AI가 듣는다.
// 러너가 next_jobs의 hears로 들을 수 있다고 알리면 report_progress의 답 say로 가고, 읽으면 heard로 돌아온다.
// 읽지 못한 말은 버리지 않고 따로 답하는 작업이 맡는다. 알리지 않는 러너의 일은 예전처럼 바로 따로 답한다.

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let restoreReviewer: (() => Promise<void>) | undefined;
let db: Database;
let worker: OutboxWorker;
/** run 권한을 준 기기 (러너) */
let runner: string;

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent ?? {};
}

const lease = async (hears = true): Promise<Json[]> =>
  (await tool(runner, 'next_jobs', { limit: 5, ...(hears ? { hears: ['claude'] } : {}) })).jobs ??
  [];

/** 이 대화의 일 하나를 빌린다 */
async function take(chat: Json, hears = true): Promise<Json> {
  const jobs = await lease(hears);
  const mine = jobs.filter((j) => j.task.payload.chat?.chatId === chat.id);
  assert.equal(mine.length, 1, JSON.stringify(jobs.map((j) => j.task.title)));
  return mine[0] as Json;
}

const open = async (message: string) =>
  ok(await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message }), 201);
const detail = async (chat: Json) => ok(await api.get(`/api/chats/${chat.id}`, owner));
const send = async (chat: Json, message: string) => {
  const { version } = (await detail(chat)).chat;
  const body = { requestId: randomUUID(), version, message };
  return api.request('POST', `/api/chats/${chat.id}/messages`, owner, body);
};
const report = (job: Json, heard: number[] = [], more: Json = {}) =>
  tool(runner, 'report_progress', {
    task_id: job.task.id,
    run_id: job.run_id,
    events: [],
    ...(heard.length > 0 ? { heard: heard.map((n) => ({ n })) } : {}),
    ...more,
  });
const submit = (job: Json, text: string) =>
  tool(runner, 'submit_result', {
    task_id: job.task.id,
    run_id: job.run_id,
    request_id: randomUUID(),
    status: 'done',
    result: { text },
  });
const texts = (list: Json[]) => list.map((s) => s.text);
/** 이 대화의 이어서 한 말과 읽음 소식 [종류, 글, 모양] */
const says = async (chat: Json) =>
  (await detail(chat)).news
    .filter((n: Json) => n.kind === 'appended' || n.kind === 'heard')
    .map((n: Json) => [n.kind, n.text, n.data]);
const replies = async (chat: Json): Promise<Json[]> => [
  ...(await db.sql`
    SELECT id, instruction, status, payload FROM task.tasks
    WHERE request_id LIKE ${`chat:${chat.id}:%:reply:%`} ORDER BY request_id`),
];

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '이어서', siteUrl: api.baseUrl, version });
  const name = `says-runner-${randomUUID().slice(0, 6)}`;
  runner = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  // 앞 파일이 남긴 일은 이 테스트가 빌리지 않게 비운다
  const first = await open('준비');
  restoreReviewer = await pauseGateReviewer(api, owner);
  await submit(await take(first), '네');
  await drain();
});

after(async () => {
  await restoreReviewer?.();
  await api.close();
});

describe('일하는 중에 이어서 말하기', () => {
  test('도는 AI에게 간다: 읽을 때까지 답마다 싣고, 읽으면 소식 한 줄. 따로 답하는 작업은 없다', async () => {
    const chat = await open('매출 표 만들어 줘');
    const job = await take(chat);
    assert.equal(job.run.hears, true, '들을 수 있는 실행이라고 러너에게 되돌려 알린다');
    assert.deepEqual((await report(job)).say, []);

    const sent = ok(await send(chat, '  11월만 해 줘 '), 201);
    assert.equal(sent.turns, 1, '회차는 그대로');
    assert.deepEqual(await replies(chat), []);
    ok(await send(chat, '원 단위로'), 201);
    const got = (await report(job)).say as Json[];
    assert.deepEqual(texts(got), ['11월만 해 줘', '원 단위로'], '오래된 것부터');
    assert.deepEqual(texts((await report(job)).say), texts(got), '읽을 때까지 다시 싣는다');

    const n = got.map((s) => s.n);
    assert.deepEqual(texts((await report(job, [n[0]])).say), ['원 단위로']);
    assert.deepEqual((await report(job, n)).say, [], '이미 알린 말을 다시 알려도 같다');
    assert.deepEqual(await says(chat), [
      ['appended', '11월만 해 줘', { hear: 'now', device: null }],
      ['appended', '원 단위로', { hear: 'now', device: null }],
      ['heard', '읽었어요', { hear: 'read', says: [n[0]] }],
      ['heard', '읽었어요', { hear: 'read', says: [n[1]] }],
    ]);

    await submit(job, '11월 매출은 1,200,000원');
    await drain();
    const turn = (await detail(chat)).turns[0];
    assert.deepEqual([turn.status, turn.reply], ['done', '11월 매출은 1,200,000원']);
    assert.deepEqual(await replies(chat), [], '답은 하나');

    ok(await send(chat, '10월은?'), 201);
    const next = await take(chat);
    assert.deepEqual(
      next.task.payload.chat.history,
      [
        { from: 'owner', text: '매출 표 만들어 줘' },
        { from: 'owner', text: '11월만 해 줘' },
        { from: 'owner', text: '원 단위로' },
        { from: 'agent', text: '11월 매출은 1,200,000원' },
      ],
      '중간에 한 말도 다음 회차의 기록에 있다',
    );
    await submit(next, '900,000원');
    await drain();
  });

  test('읽기 전에 끝나면 따로 답한다: 끝난 일이라고 알리고(late), 이 말은 기록에 두 번 나오지 않는다', async () => {
    const chat = await open('파일 정리해 줘');
    const job = await take(chat);
    ok(await send(chat, '사진은 빼고'), 201);
    const [first] = (await report(job)).say as Json[];
    ok(await send(chat, '영상도 빼고'), 201);
    await report(job, [first?.n]);
    await submit(job, '정리했어요');
    await drain();
    const [late, ...more] = await replies(chat);
    assert.deepEqual([late?.instruction, more], ['영상도 빼고', []]);
    const { chat: about } = (late as Json).payload;
    assert.deepEqual([about.reply, about.late, about.turn], [true, true, 1]);
    assert.deepEqual(about.history, [
      { from: 'owner', text: '파일 정리해 줘' },
      { from: 'owner', text: '사진은 빼고' },
      { from: 'agent', text: '정리했어요' },
    ]);
    const last = (await says(chat)).at(-1) as Json;
    assert.deepEqual([last[0], last[1], last[2].hear], ['heard', '따로 답해요', 'left']);
    const answer = await take(chat);
    assert.notEqual(answer.run?.hears, true, '답하는 작업은 이어서 듣지 않는다');
    await submit(answer, '영상도 뺐어요');
    await drain();
    assert.equal((await replies(chat)).length, 1, '한 번만');

    ok(await send(chat, '고마워'), 201);
    const next = await take(chat);
    assert.deepEqual(
      next.task.payload.chat.history.slice(-2),
      [
        { from: 'owner', text: '영상도 빼고' },
        { from: 'agent', text: '영상도 뺐어요' },
      ],
      '따로 한 답도 기록에 남는다',
    );
    await submit(next, '네');
    await drain();
  });

  test('아직 시작하지 않은 회차에 한 말은 시작할 때 함께 읽는다', async () => {
    const chat = await open('보고서 써 줘');
    ok(await send(chat, '한 장으로'), 201);
    const [said] = await says(chat);
    assert.deepEqual(said, ['appended', '한 장으로', { hear: 'start', device: null }]);
    const job = await take(chat);
    const [line] = job.chat_updates.appended as Json[];
    assert.equal(line?.text, '한 장으로', '지시문에 실린다');
    assert.deepEqual((await report(job, [line?.n])).say, [], '지시문으로 읽은 것도 알린다');
    await submit(job, '썼어요');
    await drain();
    assert.deepEqual(await replies(chat), []);
  });

  test('하위 작업을 기다리는 중이면 듣는 AI가 없으니 따로 답한다. 기다리기 직전에 온 말도', async () => {
    const chat = await open('자료 모아 줘');
    const job = await take(chat);
    ok(await send(chat, '국내만'), 201);
    await tool(job.run_token, 'split', {
      subtasks: [{ request_id: randomUUID(), title: '찾기', instruction: '찾아 줘' }],
    });
    const state = await report(job);
    assert.deepEqual([state.status, state.say], ['waiting', []]);
    ok(await send(chat, '올해 것만'), 201);
    const made = await replies(chat);
    assert.deepEqual(
      made.map((r) => [r.instruction, (r.payload as Json).chat.late ?? false]),
      [
        ['국내만', false],
        ['올해 것만', false],
      ],
    );
    assert.deepEqual(
      (await says(chat)).map((s: Json) => [s[0], s[2]?.hear ?? null]),
      [
        ['appended', 'now'],
        ['heard', 'left'],
        ['appended', null],
      ],
    );
    await db.sql`
      UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL,
        wait_until = NULL, finished_at = now()
      WHERE request_id LIKE ${`chat:${chat.id}:%`} OR parent_id = ${job.task.id}`;
  });

  test('들을 수 있다고 알리지 않은 러너(옛 앱)의 일은 예전처럼 바로 따로 답한다', async () => {
    const chat = await open('번역해 줘');
    const job = await take(chat, false);
    assert.equal(job.run.hears, false);
    ok(await send(chat, '존댓말로'), 201);
    assert.deepEqual((await report(job)).say, []);
    const [reply] = await replies(chat);
    assert.equal(reply?.instruction, '존댓말로');
    assert.deepEqual(await says(chat), [['appended', '존댓말로', null]]);
    await submit(await take(chat, false), '네');
    await submit(job, '번역');
    await drain();
    assert.equal((await replies(chat)).length, 1);
  });

  test('회차마다 10번까지. 앱에는 읽음이 say로, 기기 id는 보이지 않는다', async () => {
    const name = `says-${randomUUID().slice(0, 6)}`;
    const mac = await api.connectDevice(owner, name);
    const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
    const d = devices.find((x) => x.name === name) as Json;
    const body = { scopes: [...d.scopes, 'delegate'], version: d.version };
    ok(await api.request('PATCH', `/api/devices/${d.id}`, owner, body));
    const ask = (message: string, chat_id?: string) =>
      tool(mac, 'ask_agent', { request_id: randomUUID(), message, ...(chat_id && { chat_id }) });
    const chat = await ask('사진 골라 줘');
    const job = await take(chat);
    ok(await send(chat, 'https://photos.test/album 에서'), 201);
    for (let i = 2; i <= 10; i++) await ask(`${i}번째 말`, chat.id);
    await assert.rejects(ask('11번째 말', chat.id), /10번까지/);
    const say = (await report(job)).say as Json[];
    assert.equal(say.length, 10);
    await report(
      job,
      say.map((s) => s.n),
    );
    // 소식은 도는 트랜잭션이 끝난 뒤에 보인다 (ChatUpdateQuery의 커서). 함께 도는 다른 테스트의 것도 기다린다
    let news: Json[] = [];
    for (let i = 0; i < 100 && !news.some((n) => n.kind === 'heard'); i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 50));
      ({ news } = await tool(mac, 'agent_updates', { chat_id: chat.id }));
    }
    const shown = news.filter((n) => ['appended', 'heard'].includes(n.kind));
    assert.deepEqual(shown[0]?.say, { hear: 'now', says: [] });
    assert.deepEqual(shown.at(-1)?.say, { hear: 'read', says: say.map((s) => s.n) });
    assert.ok(!JSON.stringify(news).includes(d.id), '기기 id를 싣지 않는다');
    const [space] = await db.sql`SELECT space_id FROM task.tasks WHERE id = ${job.task.id}`;
    const actor = new AgentActor(String(space?.space_id), job.agent.id, job.task.id, new Set());
    const typed = await api.service(TaskQuery).ownerText(actor, job.task.id);
    assert.equal(
      typed.trim(),
      'https://photos.test/album 에서',
      '콘솔에서 이어서 한 말만 관리자의 글',
    );
    const all = await tool(mac, 'agent_updates', {});
    assert.ok(
      all.news.every((n: Json) => n.kind !== 'heard'),
      '읽음은 그 대화를 볼 때만 (소식 훅이 모르는 종류)',
    );
    await submit(job, '골랐어요');
    await drain();
  });

  test('동시에 보내고 보고하고 끝내도 말이 사라지거나 멈추지 않는다', async () => {
    const chat = await open('겹치기');
    const job = await take(chat);
    const heard: number[] = [];
    const reports = (async () => {
      for (let i = 0; i < 12; i++)
        for (const s of (await report(job, heard.splice(0))).say as Json[]) heard.push(s.n);
    })();
    const { version } = (await detail(chat)).chat;
    const sent = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        api.request('POST', `/api/chats/${chat.id}/messages`, owner, {
          requestId: randomUUID(),
          version,
          message: `말 ${i}`,
        }),
      ),
    );
    await reports;
    await submit(job, '끝');
    await drain();
    const taken = sent.filter((r) => r.status === 201).length;
    assert.ok(taken >= 1, sent.map((r) => r.text).join('\n'));
    assert.ok(sent.every((r) => [201, 409].includes(r.status)));
    const lines = (await says(chat)) as Json[];
    const told = lines.filter((l) => l[0] === 'heard').flatMap((l) => l[2].says);
    assert.equal(lines.filter((l) => l[0] === 'appended').length, taken);
    assert.equal(new Set(told).size, taken, '보낸 말마다 읽음이나 따로 답함');
    assert.equal(told.length, taken, '한 말에 하나');
  });
});
