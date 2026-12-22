import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';

// 지난 세션 묶음의 글자 예산 (C4b, docs/세션.md 10장). 보는 사람별: 주인만 바꾼다. 방문자 401 · 403, 기기 토큰 403.
// 작업 토큰 · memory 기기의 session_plan은 정한 예산으로 묶는다. 다른 시험과 섞이지 않게 일 종류 browser로 본다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let pusher: string;
let reader: string;
let runToken: string;
let chatId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as Json;
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

async function device(name: string, scopes: string[]): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const devices = (await api.get('/api/devices', owner)).json().devices as Json[];
  const found = devices.find((d) => d.name === name) as Json;
  const body = { scopes, version: found.version };
  ok(await api.request('PATCH', `/api/devices/${found.id}`, owner, body));
  return token;
}

/** 사람 말 하나가 회차 하나인 세션 */
async function push(asks: string[]): Promise<string> {
  const sessionId = randomUUID();
  const rec = (uuid: string, type: string, content: unknown, i: number) =>
    JSON.stringify({
      sessionId,
      cwd: '/srv/budget',
      type,
      uuid,
      timestamp: `2026-12-10T0${i}:00:00Z`,
      message: { role: type, content },
    });
  const lines = asks.flatMap((ask, i) => [
    rec(`u${i}`, 'user', ask, i),
    rec(
      `a${i}`,
      'assistant',
      [{ type: 'text', text: `${ask} 끝냈어요 ${'자세한 답 '.repeat(240)}` }],
      i,
    ),
  ]);
  const pushed = await tool(pusher, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${randomUUID()}.jsonl`,
    from_byte: 0,
    data: Buffer.from(lines.map((l) => `${l}\n`).join('')).toString('base64'),
  });
  assert.equal(pushed.ok, true, pushed.body.text);
  return String(pushed.body.sessionId);
}

describe('묶음 예산 (C4b)', () => {
  let short: string;
  let long: string;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    const body = { token: `sk-ant-oat01-${randomUUID()}` };
    ok(await api.request('PUT', '/api/ai/claude/token', owner, body));
    const runner = (await api.runnerDevice(owner, 'c4b-runner')).token;
    pusher = await device('C4b 세션 기기', ['sessions']);
    reader = await device('C4b 지난 세션 읽기', ['memory']);
    const message = { requestId: randomUUID(), message: '지난 작업 이어서' };
    chatId = String(ok(await api.request('POST', '/api/chats', owner, message), 201).id);
    const args = { wait_seconds: 0, limit: 10, tools: ['claude'] };
    const jobs = (await tool(runner, 'next_jobs', args)).body.jobs as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    runToken = String(mine?.run_token);
    short = await push(['한 가지']);
    long = await push(['첫 일', '둘째 일', '셋째 일']);
  });
  after(async () => {
    await put(owner, 2000);
    await api.close();
  });

  const put = (who: TestUser | undefined, budget: number, more: Json = {}, headers = {}) => {
    const body = { requestId: randomUUID(), for: 'browser', budget, ...more };
    return api.request('POST', '/api/sessions/plan-budgets', who, body, headers);
  };
  const stats = async () =>
    ok(await api.get('/api/sessions/plan-stats?for=browser', owner)).budget as Json;
  const plan = async (token: string, sessionId: string, turns: number[], more: Json = {}) => {
    const chosen = turns.map((n) => ({ session_id: sessionId, n, role: 'now' }));
    const got = await tool(token, 'session_plan', {
      request: '이어서 하자',
      for: 'browser',
      chosen,
      ...more,
    });
    assert.equal(got.ok, true, got.body.text);
    return got.body;
  };
  const read = async (p: Json) => {
    const args = { session_id: p.sessionId, from_seq: p.from, to_seq: p.to };
    assert.equal((await tool(runToken, 'session_read', args)).ok, true);
  };

  test('모자란 계획이 30%가 되면 올리라고 하고, 올리면 다음 계획부터 그 예산으로 묶는다', async () => {
    assert.deepEqual(await stats(), {
      now: 2000,
      base: 2000,
      steps: [2000, 3000, 4000],
      plans: 0,
      short: 0,
      suggest: null,
    });
    let one: Json = {};
    let three: Json = {};
    for (let i = 0; i < 14; i++) one = await plan(runToken, short, [1]);
    for (let i = 0; i < 5; i++) three = await plan(runToken, long, [3, 1, 2]);
    assert.deepEqual(
      (one.picks as Json[]).map((p) => p.level),
      ['full'],
    );
    assert.match(
      one.text,
      /마지막 답: 한 가지 끝냈어요 (자세한 답 ){190}/,
      '답을 300자에서 자르지 않는다',
    );
    assert.ok(three.text.length <= 2000);
    const levels = (three.picks as Json[]).map((p) => p.level);
    assert.ok(!levels.includes(null) && !levels.includes('full'), levels.join());

    await read((one.picks as Json[])[0] as Json);
    assert.equal((await stats()).short, 0, '긴 답까지 넣은 회차는 세지 않는다');
    await plan(reader, long, [1], { client_session: `codex:${randomUUID()}` });
    assert.equal((await stats()).plans, 19, 'Moda의 계획만 센다');
    three = await plan(runToken, long, [3, 1, 2]);
    await read((three.picks as Json[])[0] as Json);
    const got = await stats();
    assert.deepEqual([got.plans, got.short, got.suggest], [20, 6, 3000]);

    const res = await put(owner, 3000);
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(res.json(), { for: 'browser', budget: 3000 });
    const after = await stats();
    assert.deepEqual(
      [after.now, after.plans, after.suggest],
      [3000, 0, null],
      '옛 예산의 계획으로 또 올리라고 하지 않는다',
    );
    const wide = await plan(runToken, long, [3, 1, 2]);
    assert.equal(wide.pack.budget, 3000);
    assert.equal(wide.pack.shares, null);
    assert.ok(wide.text.length > three.text.length && wide.text.length <= 3000);
    assert.equal((await plan(reader, long, [1])).pack.budget, 3000, '사람의 도구에도 같은 예산');
    assert.equal((await plan(reader, long, [1], { budget: 700 })).pack.budget, 700);
    const score = await tool(reader, 'session_plan', { request: '첫 일', for: 'browser' });
    assert.equal(score.body.pack.budget, 3000, '점수로 고를 때도');
    const code = await tool(reader, 'session_plan', { request: '첫 일', for: 'code' });
    assert.equal(code.body.pack.budget, 5000, '일 종류마다 따로');
  });

  test('주인만, 정한 값만, 같은 요청은 한 번', async () => {
    const requestId = randomUUID();
    assert.equal((await put(owner, 4000, { requestId })).json().budget, 4000);
    assert.equal((await put(owner, 2000)).json().budget, 2000);
    assert.equal((await put(owner, 4000, { requestId })).json().budget, 2000);
    assert.equal((await put(owner, 2500)).status, 400);
    assert.equal((await put(owner, 6000)).status, 400, '대화의 값은 브라우저에 쓰지 못한다');
    assert.equal((await put(owner, 2000, { for: 'mail' })).status, 400);
    assert.ok([401, 403].includes((await put(undefined, 3000)).status));
    const headers = { authorization: `Bearer ${reader}` };
    assert.ok([401, 403].includes((await put(undefined, 3000, {}, headers)).status));
    assert.equal((await stats()).now, 2000);
  });
});
