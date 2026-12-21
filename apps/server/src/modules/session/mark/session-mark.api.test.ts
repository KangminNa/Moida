import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 계획 칩 고치기 · 사람이 넣은 세션 (C4a, docs/세션.md 10장). 보는 사람별:
// 방문자 · 기기: POST api/sessions/plan-marks 403. 주인: 그 대화의 계획에 나온 세션만 고친다 (다음 계획부터, 그 대화만)
// 작업 토큰(Moda): session_plan의 pins · 대화의 늘 넣기가 맨 위(via pin), 빼기는 고르지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let pusher: string;
let runToken: string;
let chatId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const json = res.json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

async function device(name: string, scopes: string[]): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const devices = (await api.get('/api/devices', owner)).json().devices as Json[];
  const found = devices.find((d) => d.name === name);
  assert.ok(found);
  ok(
    await api.request('PATCH', `/api/devices/${found.id}`, owner, {
      scopes,
      version: found.version,
    }),
  );
  return token;
}

/** 이 대화의 회차를 러너가 빌린다 */
async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

/** 회차 둘짜리 세션 하나: 첫 회차에 file을 고치고 말에 word를 남기며, 다음 말이 승인 */
async function pushSession(
  file: string,
  word: string,
  opts: { sid?: string; at?: string; extra?: Json } = {},
): Promise<string> {
  const sid = opts.sid ?? randomUUID();
  const rec = (uuid: string, type: 'user' | 'assistant', content: unknown) =>
    JSON.stringify({
      sessionId: sid,
      cwd: '/srv/plan',
      type,
      uuid,
      timestamp: opts.at ?? '2026-12-10T00:00:01Z',
      message: { role: type, content },
      ...opts.extra,
    });
  const data = [
    rec('p1', 'user', `${word} 고쳐 줘`),
    rec('p2', 'assistant', [
      { type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: `/srv/plan/src/${file}` } },
    ]),
    rec('p3', 'user', [{ type: 'tool_result', tool_use_id: 'e1', content: '고쳤어요' }]),
    rec('p4', 'assistant', [{ type: 'text', text: `${word}을 고쳤어요` }]),
    rec('p5', 'user', '진행'),
  ]
    .map((l) => `${l}\n`)
    .join('');
  const pushed = await tool(pusher, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${randomUUID()}.jsonl`,
    from_byte: 0,
    data: Buffer.from(data).toString('base64'),
  });
  assert.equal(pushed.ok, true, pushed.body.text);
  return String(pushed.body.sessionId);
}

const u = randomUUID().slice(0, 8);
const file = `mark${u}.ts`;
const word = `lime${u}`;

/** 새 대화 하나와 그 첫 회차의 작업 토큰 */
async function chatWithToken(
  runner: string,
  refs?: Json[],
): Promise<{ id: string; token: string; job: Json }> {
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: `${word} 이어서`,
      ...(refs ? { refs } : {}),
    }),
    201,
  );
  const job = await lease(runner, String(chat.id));
  return { id: String(chat.id), token: String(job.run_token), job };
}

const mark = (chat: string, sessionId: string, m: string, n?: number, requestId = randomUUID()) =>
  api.request('POST', '/api/sessions/plan-marks', owner, {
    requestId,
    chatId: chat,
    sessionId,
    mark: m,
    ...(n ? { n } : {}),
  });

describe('계획 칩 고치기 (C4a)', () => {
  let runner: string;
  let a: string;
  let b: string;
  let lone: string;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    runner = (await api.runnerDevice(owner, `c4-runner-${u}`)).token;
    pusher = await device(`C4 세션 기기 ${u}`, ['sessions']);
    a = await pushSession(file, word);
    b = await pushSession(file, `${word} 다시`);
    lone = await pushSession(`lone${u}.ts`, `따로${u}`);
  });
  after(() => api.close());

  test('방문자 · 기기는 고치지 못하고, 모양 · 대상이 틀리면 막는다', async () => {
    const { id, token } = await chatWithToken(runner);
    const plan = await tool(token, 'session_plan', { request: `${word} 이어서` });
    assert.equal(plan.ok, true, plan.body.text);
    const body = { requestId: randomUUID(), chatId: id, sessionId: a, mark: 'drop' };
    assert.equal(
      (await api.request('POST', '/api/sessions/plan-marks', TestUser.visitor, body)).status,
      403,
    );
    assert.equal((await mark(id, a, 'hide')).status, 400);
    assert.equal((await mark(id, randomUUID(), 'drop')).status, 404);
    const outside = await mark(id, lone, 'drop');
    assert.equal(outside.status, 422, outside.text);
    assert.equal(outside.json().reason, 'not_in_chat');
  });

  test('빼기는 그 대화의 다음 계획부터, 되돌리면 다시 · 같은 requestId는 한 번', async () => {
    const one = await chatWithToken(runner);
    const two = await chatWithToken(runner);
    const first = await tool(one.token, 'session_plan', { request: `${word} 이어서` });
    const ids = (first.body.picks as Json[]).map((p) => p.sessionId);
    assert.ok(ids.includes(a) && ids.includes(b), JSON.stringify(ids));

    const rid = randomUUID();
    const marked = ok(await mark(one.id, a, 'drop', undefined, rid), 201);
    assert.deepEqual(
      (marked.marks as Json[]).map((m) => [m.sessionId, m.n, m.mark]),
      [[a, null, 'drop']],
    );
    ok(await mark(one.id, a, 'drop', undefined, rid), 201);
    const log = ok(await api.get(`/api/sessions/uses?chat_id=${one.id}`, owner));
    assert.equal((log.marks as Json[]).length, 1, '같은 requestId는 한 번');

    const next = await tool(one.token, 'session_plan', { request: `${word} 이어서` });
    const nextIds = (next.body.picks as Json[]).map((p) => p.sessionId);
    assert.ok(!nextIds.includes(a) && nextIds.includes(b), JSON.stringify(nextIds));
    assert.deepEqual(next.body.signals.drops, [a]);

    const other = await tool(two.token, 'session_plan', { request: `${word} 이어서` });
    assert.ok(
      (other.body.picks as Json[]).some((p) => p.sessionId === a),
      '다른 대화는 그대로',
    );

    ok(await mark(one.id, a, 'undo'), 201);
    const back = await tool(one.token, 'session_plan', { request: `${word} 이어서` });
    assert.ok((back.body.picks as Json[]).some((p) => p.sessionId === a));
    const cleared = ok(await api.get(`/api/sessions/uses?chat_id=${one.id}`, owner));
    assert.deepEqual(cleared.marks, []);
  });

  test('늘 넣기 · 사람이 @로 넣은 세션은 지금 잇는 것의 맨 위 (via pin)', async () => {
    const one = await chatWithToken(runner);
    const seen = await tool(one.token, 'session_read', { session_id: lone, from_seq: 1 });
    assert.equal(seen.ok, true, seen.body.text);
    ok(await mark(one.id, lone, 'pin', 1), 201);
    const plan = await tool(one.token, 'session_plan', { request: `${word} 이어서` });
    const top = (plan.body.picks as Json[])[0];
    assert.deepEqual(
      [top?.sessionId, top?.n, top?.via, top?.section],
      [lone, 1, 'pin', 'now'],
      JSON.stringify(plan.body.picks),
    );
    assert.ok(((top?.why ?? []) as string[]).some((w) => w.startsWith('사람이 넣음')));
    assert.match(String(plan.body.text), /^## 지금 잇는 것/);

    // 대화의 참조로 넣은 세션 → 러너가 pins로 보낸다 (여기서는 도구에 직접)
    const refs = [{ kind: 'session', id: lone, n: 1, title: '따로 본 세션' }];
    const two = await chatWithToken(runner, refs);
    const sent = (two.job.task.payload.refs ?? []) as Json[];
    assert.deepEqual(
      sent.map((r) => [r.kind, r.id, r.n, r.title]),
      [['session', lone, 1, '따로 본 세션']],
    );
    const pinned = await tool(two.token, 'session_plan', {
      request: '아무 관련 없는 말',
      pins: [`${lone}#1`, `${randomUUID()}`],
    });
    assert.equal(pinned.ok, true, pinned.body.text);
    const picks = pinned.body.picks as Json[];
    assert.deepEqual(
      picks.map((p) => [p.sessionId, p.via]),
      [[lone, 'pin']],
      '없는 세션의 핀은 건너뛴다',
    );
    assert.equal(
      (pinned.body.signals.pins as string[])[0],
      `${lone}#1`,
      '계획에는 부른 핀 그대로 남는다',
    );
    const bad = await tool(two.token, 'session_plan', { request: 'x', pins: ['nope'] });
    assert.equal(bad.ok, false);
    const many = await chatWithToken(runner, [
      { kind: 'session', id: a },
      { kind: 'session', id: b },
      { kind: 'session', id: lone },
      { kind: 'session', id: randomUUID() },
    ]).catch((e: Error) => e);
    assert.ok(many instanceof Error, '세션은 한 메시지에 3개까지');
  });

  test('뺀 회차는 배우기에서 dropped로 센다', async () => {
    const one = await chatWithToken(runner);
    const plan = await tool(one.token, 'session_plan', { request: `${word} 이어서` });
    const placed = (plan.body.picks as Json[]).find((p) => p.level !== null && p.sessionId === b);
    assert.ok(placed, JSON.stringify(plan.body.picks));
    ok(await mark(one.id, b, 'drop', placed.n), 201);
    const stats = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    const row = (stats.sections as Json[]).find((x) => x.section === placed.section) as Json;
    assert.ok(row.dropped >= 1, JSON.stringify(stats.sections));
  });
});
