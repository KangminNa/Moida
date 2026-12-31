import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { DesignPlan } from '../../../testing/design-plan';
import { pauseGateReviewer } from '../../../testing/gate-reviewer';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 대화에 사진 붙이기 (2026-12-31): 팀원과 Moida 앱도, 일하는 중에도, 글 없이도 보낸다. 앱은 모델 · 생각 정도도 함께 정한다.
// 도는 AI가 사진을 받는 러너면 say에 사진이 실리고, 아니면 따로 답하는 작업이 사진과 함께 맡는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let restoreReviewer: (() => Promise<void>) | undefined;
let db: Database;
let worker: OutboxWorker;
/** run 권한을 준 기기 (러너) */
let runner: string;
/** Moida 앱 */
let app: string;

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
const send = async (chat: Json, body: Json, path = 'messages', who = owner) => {
  const { version } = (await detail(chat)).chat;
  const all = { requestId: randomUUID(), version, ...body };
  return api.request('POST', `/api/chats/${chat.id}/${path}`, who, all);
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
  await api.request('PUT', '/api/space', owner, { name: '사진', siteUrl: api.baseUrl, version });
  const name = `photo-runner-${randomUUID().slice(0, 6)}`;
  runner = await api.connectDevice(owner, name);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === name) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  app = await TestHub.device(api, owner, `photo-app-${randomUUID().slice(0, 6)}`);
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

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(16),
]);
const put = (name: string, headers: Record<string, string>, body: Buffer = PNG) =>
  fetch(`${api.baseUrl}/api/outputs/photos?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body: new Uint8Array(body),
  });
const photo = async (
  name: string,
  headers = { cookie: owner.header } as Record<string, string>,
) => {
  const res = await put(name, headers);
  assert.equal(res.status, 201);
  return ((await res.json()) as Json).id as string;
};
const byApp = () => ({ authorization: `Bearer ${app}` });
const refs = (...ids: string[]) => ids.map((id) => ({ kind: 'output', id }));
/** 그 작업의 참조 [제목, 사진] */
const shown = (payload: Json) => (payload.refs ?? []).map((r: Json) => [r.title, r.image]);
/** 러너가 그 사진을 받을 수 있는가 */
const fetchable = async (job: Json, id: string) => {
  const res = await api.mcp(runner, 'tools/call', {
    name: 'begin_download',
    arguments: { task_id: job.task.id, output_id: id },
  });
  return (res.json().result as Json).isError !== true;
};

describe('사진 올리기 (POST /api/outputs/photos)', () => {
  test('관리자 · 팀원 · 앱이 올린다. 그림이 아니거나 10MB가 넘으면 받지 않는다', async () => {
    const { user: member } = await api.joinMember(owner, `사진 팀원 ${randomUUID().slice(0, 6)}`);
    for (const headers of [{ cookie: owner.header }, { cookie: member.header }, byApp()])
      assert.equal((await put('a.png', headers)).status, 201);
    assert.equal((await put('a.png', {})).status, 403);
    const plain = await api.connectDevice(owner, `photo-plain-${randomUUID().slice(0, 6)}`);
    assert.equal((await put('a.png', { authorization: `Bearer ${plain}` })).status, 403);
    const text = await put('a.png', byApp(), Buffer.from('<svg></svg>'));
    assert.equal(text.status, 422);
    assert.match(await text.text(), /PNG · JPEG · WebP · GIF 사진만 붙여요/);
    const big = await put('a.png', byApp(), Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]));
    assert.equal(big.status, 413);
  });

  test('팀원이 자기 대화에 사진만 보낸다. 보관함의 다른 것은 붙이지 못한다', async () => {
    const mark = randomUUID().slice(0, 6);
    const { user: member } = await api.joinMember(owner, `사진 팀원 ${mark}`);
    const name = `사진 팀원 PC ${mark}`;
    const link = await TestHub.ready(api, await TestHub.device(api, member, name), { name });
    const hubs = ok(await api.get('/api/hubs', member)).hubs as Json[];
    const target = hubs.find((h) => h.name === name)?.id;
    const id = await photo('팀원.png', { cookie: member.header });
    const body = { requestId: randomUUID(), refs: refs(id), target };
    const chat = ok(await api.request('POST', '/api/chats', member, body), 201);
    const [turn] = (await detail(chat)).turns;
    assert.equal(turn.message, '사진을 보냈어요');
    assert.deepEqual(shown(turn), [['팀원.png', true]]);
    const other = { ...body, requestId: randomUUID(), refs: refs(randomUUID()), message: '봐 줘' };
    assert.equal((await api.request('POST', '/api/chats', member, other)).status, 403);
    const blank = { requestId: randomUUID(), message: '  ', target };
    assert.equal((await api.request('POST', '/api/chats', member, blank)).status, 422);
    link.close();
    await db.sql`UPDATE task.tasks SET status = 'cancelled', finished_at = now() WHERE request_id LIKE ${`chat:${chat.id}:%`}`;
  });
});

describe('일하는 중에 사진 보내기', () => {
  test('사진을 받는 러너에게는 say에 실리고, 그 사진만 내려받을 수 있다', async () => {
    const chat = await open('화면 고쳐 줘');
    const job = await take(chat);
    const [id, other] = [await photo('오류.png'), await photo('남의것.png')];
    ok(await send(chat, { refs: refs(id) }), 201);
    const [say] = (await report(job, [], { photos: true })).say as Json[];
    assert.deepEqual([say?.text, say?.photos], ['사진을 보냈어요', [{ id, title: '오류.png' }]]);
    assert.deepEqual([await fetchable(job, id), await fetchable(job, other)], [true, false]);
    assert.deepEqual((await report(job, [say?.n], { photos: true })).say, []);
    assert.deepEqual(await replies(chat), []);
    const said = (await detail(chat)).news.find((n: Json) => n.kind === 'appended');
    assert.deepEqual(shown(said.data), [['오류.png', true]], '화면이 그 말에 사진을 그린다');
    await submit(job, '고쳤어요');
    await drain();
  });

  test('사진을 받지 못하는 옛 러너면 그 말만 따로 답한다', async () => {
    const chat = await open('목록 만들어 줘');
    const job = await take(chat);
    const id = await photo('목록.png');
    ok(await send(chat, { message: '이대로', refs: refs(id) }), 201);
    ok(await send(chat, { message: '세 줄만' }), 201);
    assert.deepEqual(
      ((await report(job)).say as Json[]).map((s) => s.text),
      ['세 줄만'],
    );
    const [reply] = await replies(chat);
    assert.deepEqual([reply?.instruction, shown(reply?.payload)], ['이대로', [['목록.png', true]]]);
    await submit(job, '만들었어요');
    await drain();
    // 읽었다고 알리지 않은 말도 끝난 뒤 따로 답한다
    const rest = (await lease()).filter((j) => j.task.payload.chat?.chatId === chat.id);
    assert.deepEqual(rest.map((j) => j.instruction).sort(), ['세 줄만', '이대로']);
    for (const j of rest) await submit(j, '네');
    await drain();
  });

  test('아직 시작하지 않은 일이면 시작할 때 함께 간다. 다시 빌려도 빠지지 않는다', async () => {
    const chat = await open('표 만들어 줘');
    const id = await photo('표.png');
    ok(await send(chat, { message: '이 표처럼', refs: refs(id) }), 201);
    const job = await take(chat);
    assert.deepEqual(shown(job.task.payload), [['표.png', true]]);
    assert.equal(await fetchable(job, id), true);
    assert.deepEqual((await detail(chat)).turns[0].refs, [], '첫 말의 사진으로 보이지 않는다');
    const late = await photo('나중.png');
    ok(await send(chat, { message: '이것도', refs: refs(late) }), 201);
    await tool(runner, 'release_job', {
      task_id: job.task.id,
      run_id: job.run_id,
      reason: '껐어요',
    });
    await db.sql`UPDATE task.tasks SET next_run_at = NULL WHERE id = ${job.task.id}`.catch(
      () => null,
    );
    const again = await take(chat);
    assert.deepEqual(shown(again.task.payload), [
      ['표.png', true],
      ['나중.png', true],
    ]);
    await submit(again, '했어요');
    await drain();
  });

  test('듣지 못하는 실행이면 따로 답하는 작업이 사진을 본다. 사진이 아닌 참조는 여전히 받지 않는다', async () => {
    const chat = await open('조사해 줘');
    const job = await take(chat, false);
    const id = await photo('조사.png');
    ok(await send(chat, { message: '이 회사', refs: refs(id) }), 201);
    const [reply] = await replies(chat);
    assert.deepEqual(shown(reply?.payload), [['조사.png', true]]);
    const said = (await detail(chat)).news.find((n: Json) => n.kind === 'appended');
    assert.deepEqual([said.data.hear, shown(said.data)], [undefined, [['조사.png', true]]]);
    const url = await send(chat, {
      message: '여기도',
      refs: [{ kind: 'url', url: 'https://example.com' }],
    });
    assert.equal(url.status, 422);
    assert.match(url.text, /일하는 중에는 사진만 넣어요/);

    ok(await send(chat, { message: '이걸로 바꿔', refs: refs(id) }, 'redirect'), 201);
    const turns = (await detail(chat)).turns;
    assert.deepEqual(shown(turns.at(-1)), [['조사.png', true]], '지시를 바꿀 때도 실린다');
    await submit(await take(chat), '네');
    await drain();
  });
});

describe('Moida 앱에서 사진 · 모델 (ask_agent · chat_options)', () => {
  test('사진과 모델을 함께 보내고, 다음 말에 바꾼다. 주지 않으면 그대로', async () => {
    const options = await tool(app, 'chat_options');
    assert.equal(options.engine.name, 'claude');
    assert.deepEqual(
      options.models.map((m: Json) => m.value),
      [
        ...['opus', 'sonnet', 'haiku'],
        ...['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5'],
      ],
    );
    assert.deepEqual(options.chosen, { model: '', effort: '' });
    assert.ok(options.efforts.includes('high'));

    const id = await photo('앱.png', byApp());
    const ask = (more: Json) => tool(app, 'ask_agent', { request_id: randomUUID(), ...more });
    const picks = { model: 'opus', effort: 'high' };
    const sent = await ask({ message: '', images: [{ id }], ...picks });
    const chat = { id: sent.id };
    const [turn] = (await detail(chat)).turns;
    assert.deepEqual([turn.message, shown(turn)], ['사진을 보냈어요', [['앱.png', true]]]);
    const { said } = await tool(app, 'agent_updates', { chat_id: chat.id });
    assert.deepEqual(
      said.map((x: Json) => [x.text, x.photos]),
      [['사진을 보냈어요', 1]],
      '앱을 다시 열어도 사진이 있던 말로 보인다',
    );
    const chosen = async () => (await tool(app, 'chat_options', { chat_id: chat.id })).chosen;
    assert.deepEqual(await chosen(), picks);
    const [row] = await db.sql`SELECT payload FROM task.tasks WHERE id = ${turn.taskId}`;
    assert.deepEqual(row?.payload.runtime, picks);

    await ask({ chat_id: chat.id, message: '하나 더' });
    assert.deepEqual(await chosen(), picks);
    await ask({ chat_id: chat.id, message: '빠르게', model: 'haiku', effort: '' });
    assert.deepEqual(await chosen(), { model: 'haiku', effort: '' });
    await ask({ chat_id: chat.id, message: '이 버전으로', model: 'claude-opus-5-5', effort: '' });
    assert.deepEqual(await chosen(), { model: 'claude-opus-5-5', effort: '' });
    const wrong = await api.mcp(app, 'tools/call', {
      name: 'ask_agent',
      arguments: { request_id: randomUUID(), message: '안녕', images: [{ id: randomUUID() }] },
    });
    assert.equal((wrong.json().result as Json).isError, true);
  });

  test('팀원의 앱도 고르고, 남의 대화는 보지 못한다', async () => {
    const { user: member } = await api.joinMember(owner, `앱 팀원 ${randomUUID().slice(0, 6)}`);
    const theirs = await TestHub.device(api, member, `photo-mate-${randomUUID().slice(0, 6)}`);
    assert.equal((await tool(theirs, 'chat_options')).engine.name, 'claude');
    const chat = await open('관리자의 대화');
    const res = await api.mcp(theirs, 'tools/call', {
      name: 'chat_options',
      arguments: { chat_id: chat.id },
    });
    assert.equal((res.json().result as Json).isError, true);
    const plain = await api.mcp(runner, 'tools/call', { name: 'chat_options', arguments: {} });
    assert.ok(plain.json().error || (plain.json().result as Json).isError);
    await submit(await take(chat), '네');
  });
});
