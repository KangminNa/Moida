import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 붙인 세션 보기 · 보내지 않기 (F3, docs/세션.md 11장). 보는 사람별:
// memory 기기(앱): 자기가 붙인 것만 보고 막는다. 다른 기기의 것은 보지 못한다. 되돌리기는 없다
// 막은 세션: 기기의 모든 세션 읽기에서 빠지고, Moda(작업 토큰) · 주인에게는 그대로 보인다
// 주인: 막은 목록(GET api/sessions/withheld)과 되돌리기(POST api/sessions/share-undo). 방문자 · 기기 403

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let pusher: string;
let app: string;
let other: string;
let runToken: string;

const u = randomUUID().slice(0, 8);
const file = `${u}.ts`;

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

async function call(token: string, name: string, args: Json): Promise<Json> {
  const got = await tool(token, name, args);
  assert.equal(got.ok, true, got.body.text);
  return got.body;
}

async function device(name: string, scopes: string[]): Promise<string> {
  const token = await api.connectDevice(owner, name);
  const devices = (await api.get('/api/devices', owner)).json().devices as Json[];
  const found = devices.find((d) => d.name === name) as Json;
  const body = { scopes, version: found.version };
  ok(await api.request('PATCH', `/api/devices/${found.id}`, owner, body));
  return token;
}

/** 회차마다 같은 파일을 고치는 세션 */
async function push(asks: string[], sid: string = randomUUID(), extra: Json = {}): Promise<string> {
  const rec = (uuid: string, type: string, content: unknown, i: number) =>
    JSON.stringify({
      sessionId: sid,
      cwd: '/srv/share',
      type,
      uuid,
      timestamp: `2026-12-11T0${i}:00:00Z`,
      message: { role: type, content },
      ...extra,
    });
  const input = { file_path: `/srv/share/${file}` };
  const lines = asks.flatMap((ask, i) => [
    rec(`u${i}`, 'user', ask, i),
    rec(`w${i}`, 'assistant', [{ type: 'tool_use', id: `t${i}`, name: 'Edit', input }], i),
    rec(`r${i}`, 'user', [{ type: 'tool_result', tool_use_id: `t${i}`, content: '고침' }], i),
    rec(`a${i}`, 'assistant', [{ type: 'text', text: `${ask} 끝냈어요` }], i),
  ]);
  const pushed = await call(pusher, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${randomUUID()}.jsonl`,
    from_byte: 0,
    data: Buffer.from(lines.map((l) => `${l}\n`).join('')).toString('base64'),
  });
  return String(pushed.sessionId);
}

const attach = (token: string, chosen: Json[], tool_ = 'claude_code') =>
  call(token, 'session_plan', {
    request: `비밀${u} 이어서`,
    chosen,
    client_session: `${tool_}:${randomUUID()}`,
  });
const pick = (session_id: string, n: number) => ({ session_id, n, role: 'now', why: '이어짐' });

describe('붙인 세션 보기 · 보내지 않기 (F3)', () => {
  let secret: string;
  let child: string;
  let open: string;
  let planId: string;
  const sid = randomUUID();

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    const body = { token: `sk-ant-oat01-${randomUUID()}` };
    ok(await api.request('PUT', '/api/ai/claude/token', owner, body));
    const runner = (await api.runnerDevice(owner, 'f3-runner')).token;
    pusher = await device('F3 세션 기기', ['sessions']);
    app = await device('F3 노트북 · 지난 세션', ['memory']);
    other = await device('F3 다른 기기', ['memory']);
    const message = { requestId: randomUUID(), message: 'F3 확인' };
    const chatId = String(ok(await api.request('POST', '/api/chats', owner, message), 201).id);
    const jobs = (
      await call(runner, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] })
    ).jobs as Json[];
    runToken = String(jobs.find((j) => j.task.payload?.chat?.chatId === chatId)?.run_token);

    secret = await push([`비밀${u} 급여 정리`, `비밀${u} 표 고치기`], sid);
    child = await push([`비밀${u} 하위 조사`], sid, { isSidechain: true, agentId: `k${u}` });
    open = await push([`공개${u} 비밀${u} 문서`]);
  });
  after(() => api.close());

  test('앱은 자기가 붙인 것만 최근 것부터 본다. 묶음에 실린 회차와 30일 수', async () => {
    assert.deepEqual(await call(app, 'session_shared', {}), {
      items: [],
      stats: { turns: 0, misfits: 0 },
    });
    await attach(app, []);
    const plan = await attach(app, [pick(secret, 1), pick(open, 1)], 'codex');
    planId = String(plan.planId);
    const got = await call(app, 'session_shared', {});
    assert.equal(got.items.length, 1, '볼 것이 없던 계획은 적지 않는다');
    const item = (got.items as Json[])[0] as Json;
    assert.deepEqual([item.planId, item.tool], [planId, 'codex']);
    assert.equal(item.request, `비밀${u} 이어서`);
    assert.deepEqual(
      (item.picks as Json[]).map((p) => [p.sessionId, p.n, p.ask, p.mark]),
      [
        [secret, 1, `비밀${u} 급여 정리`, null],
        [open, 1, `공개${u} 비밀${u} 문서`, null],
      ],
    );
    assert.deepEqual(got.stats, { turns: 2, misfits: 0 });
    assert.deepEqual((await call(other, 'session_shared', {})).items, [], '다른 기기의 것');
  });

  const mark = (token: string, more: Json = {}) =>
    tool(token, 'session_share_mark', {
      request_id: randomUUID(),
      plan_id: planId,
      session_id: secret,
      n: 1,
      mark: 'withhold',
      ...more,
    });

  test('이 기기가 붙인 회차만 고친다. 되돌리기는 받지 않고, Moda · 세션 기기는 부르지 못한다', async () => {
    for (const [token, more] of [
      [other, {}],
      [app, { n: 2 }],
      [app, { plan_id: randomUUID() }],
      [app, { session_id: child }],
    ] as const) {
      const got = await mark(token, more);
      assert.equal(got.ok, false);
      assert.match(got.body.text, /not_shared/);
    }
    assert.equal((await mark(app, { mark: 'undo' })).ok, false);
    assert.equal((await mark(runToken)).ok, false);
    assert.equal((await mark(pusher)).ok, false);
    assert.equal((await tool(runToken, 'session_shared', {})).ok, false);
    const listing = (await api.mcp(runToken, 'tools/list', {})).json() as Json;
    const listed = listing.result.tools as Json[];
    assert.ok(!listed.some((t) => /^session_share/.test(t.name)), 'Moda의 목록에도 없다');
  });

  test('안 맞음: 성적에만 남고 다음 고르기는 그대로. 같은 요청 · 같은 회차는 한 번', async () => {
    const request_id = randomUUID();
    assert.equal((await mark(app, { mark: 'misfit', request_id })).ok, true);
    assert.equal((await mark(app, { mark: 'misfit', request_id })).ok, true);
    const again = await mark(app, { mark: 'misfit' });
    assert.deepEqual(again.body.stats, { turns: 2, misfits: 1 });
    assert.equal(again.body.items[0].picks[0].mark, 'misfit');
    const cards = await call(app, 'session_cards', { request: `비밀${u}` });
    assert.ok((cards.refs as Json[]).some((r) => r.sessionId === secret));
    assert.deepEqual(ok(await api.get('/api/sessions/withheld', owner)).sessions, []);
  });

  test('보내지 않기: 어느 기기의 어느 읽기에서도 그 세션과 하위 세션이 빠진다. Moda · 주인은 그대로', async () => {
    /** 도구마다 막은 세션이 답에 나오는지 (못 읽으면 거절) */
    const reads: readonly [string, Json][] = [
      ['session_find', { query: `비밀${u}` }],
      ['session_find', { target: `file:${file}` }],
      ['session_trail', { target: `file:${file}` }],
      ['session_cards', { request: `비밀${u}` }],
      ['session_cards', { request: `비밀${u}`, sessions: [secret, child, open] }],
      ['session_plan', { request: `비밀${u} 급여`, limit: 20 }],
      ['session_plan', { request: `비밀${u}`, pins: [secret, child, open] }],
      [
        'session_plan',
        { request: `비밀${u}`, chosen: [pick(secret, 1), pick(child, 1), pick(open, 1)] },
      ],
      ['session_plan', { request: 'x', chosen: [pick(open, 1)], pins: [`${secret}#1`] }],
      ['session_related', { session_id: open }],
      ['session_outline', { session_id: open }],
    ];
    const leaks = async (token: string) => {
      const out: string[] = [];
      for (const [name, args] of reads) {
        const text = JSON.stringify(await call(token, name, args));
        assert.ok(
          text.includes(open) || name === 'session_related',
          `${name} ${JSON.stringify(args)}: 남은 세션은 보인다 ${text}`,
        );
        // 물음의 낱말은 답의 signals에 그대로 돌아온다. 막은 세션의 말 · id를 본다
        if ([secret, child, '급여 정리', '하위 조사'].some((x) => text.includes(x)))
          out.push(`${name} ${JSON.stringify(args)}`);
      }
      return out;
    };
    assert.equal((await leaks(app)).length, reads.length, '막기 전에는 도구마다 보인다');

    const held = await mark(app);
    assert.equal(held.ok, true, held.body.text);
    const picks = held.body.items[0].picks as Json[];
    assert.deepEqual([picks[0]?.mark, picks[0]?.ask, picks[1]?.mark], ['withhold', null, null]);

    for (const token of [app, other]) {
      assert.deepEqual(await leaks(token), []);
      for (const id of [secret, child])
        for (const name of ['session_read', 'session_outline', 'session_related']) {
          const from = name === 'session_read' ? { from_seq: 1 } : {};
          const got = await tool(token, name, { session_id: id, ...from });
          assert.equal(got.ok, false, `${name} ${id}`);
          assert.match(got.body.text, /찾을 수 없어요/);
        }
    }
    const later = await push([`비밀${u} 뒤에 생긴 하위`], sid, {
      isSidechain: true,
      agentId: `z${u}`,
    });
    assert.equal(
      (await tool(app, 'session_read', { session_id: later, from_seq: 1 })).ok,
      false,
      '막은 뒤에 생긴 하위 세션',
    );
    assert.equal((await leaks(runToken)).length, reads.length, 'Moda에게는 그대로');
    ok(await api.get(`/api/sessions/${secret}`, owner));
  });

  test('되돌리기는 주인만 웹에서. 목록에서 빠지고 기기에 다시 보인다', async () => {
    const undo = (who: TestUser | undefined, sessionId = secret, requestId = randomUUID()) =>
      api.request('POST', '/api/sessions/share-undo', who, { requestId, sessionId });
    const list = ok(await api.get('/api/sessions/withheld', owner)).sessions as Json[];
    assert.deepEqual(
      list.map((s) => [s.sessionId, s.tool]),
      [[secret, 'claude_code']],
      '하위 세션은 따로 적지 않는다',
    );
    assert.ok([401, 403].includes((await undo(TestUser.visitor)).status));
    assert.ok(
      [401, 403].includes((await api.get('/api/sessions/withheld', TestUser.visitor)).status),
    );
    assert.equal((await undo(owner, randomUUID())).status, 404);
    const requestId = randomUUID();
    assert.deepEqual(ok(await undo(owner, secret, requestId), 201).sessions, []);
    assert.equal((await tool(app, 'session_read', { session_id: child, from_seq: 1 })).ok, true);
    assert.equal((await mark(app)).ok, true);
    assert.equal(
      ok(await undo(owner, secret, requestId), 201).sessions.length,
      1,
      '옛 되돌리기 요청이 다시 와도 새로 막은 것은 풀리지 않는다',
    );
    ok(await undo(owner), 201);
  });
});
