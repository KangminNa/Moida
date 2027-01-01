import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 빠른 모델이 고르기 (C5a, docs/세션.md 10장). 보는 사람별:
// 작업 토큰(러너): session_cards로 세션 → 회차 카드를 보고 session_plan의 chosen으로 넘긴다. 기록된다
// memory 기기(사람의 AI 도구): 카드를 보지만 고르는 방법 · 승인 거르기와 상관없고 기록하지 않는다. sessions 기기: 부르지 못한다
// 주인: 고르는 방법을 바꾸고(POST api/sessions/plan-prefs) 방법마다의 성적을 본다. 방문자 · 기기 403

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
async function push(asks: string[], opts: { sid?: string; extra?: Json } = {}): Promise<string> {
  const sessionId = opts.sid ?? randomUUID();
  const rec = (uuid: string, type: string, content: unknown, i: number) =>
    JSON.stringify({
      sessionId,
      cwd: '/srv/choose',
      type,
      uuid,
      timestamp: `2026-12-10T0${i}:00:00Z`,
      message: { role: type, content },
      ...opts.extra,
    });
  const lines = asks.flatMap((ask, i) => [
    rec(`u${i}`, 'user', ask, i),
    rec(`a${i}`, 'assistant', [{ type: 'text', text: `${ask} 끝냈어요` }], i),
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

const u = randomUUID().slice(0, 8);
const cards = (token: string, request: string, more: Json = {}) =>
  tool(token, 'session_cards', { request, ...more });
const refOf = (body: Json, sessionId: string, n: number | null = null) =>
  (body.refs as Json[]).find((r) => r.sessionId === sessionId && r.n === n)?.ref as string;

describe('빠른 모델이 고르기 (C5a)', () => {
  let newsletter: string;
  let calendar: string;
  let child: string;
  /** 다른 시험이 같은 DB에 남긴 점수 계획 수 */
  let scored: number;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    const body = { token: `sk-ant-oat01-${randomUUID()}` };
    ok(await api.request('PUT', '/api/ai/claude/token', owner, body));
    const runner = (await api.runnerDevice(owner, 'c5-runner')).token;
    pusher = await device('C5 세션 기기', ['sessions']);
    reader = await device('C5 지난 세션 읽기', ['memory']);
    const message = { requestId: randomUUID(), message: '지난 작업 이어서' };
    chatId = String(ok(await api.request('POST', '/api/chats', owner, message), 201).id);
    const args = { wait_seconds: 0, limit: 10, tools: ['claude'] };
    const jobs = (await tool(runner, 'next_jobs', args)).body.jobs as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chatId);
    runToken = String(mine?.run_token);

    scored = ok(await api.get('/api/sessions/plan-stats?for=chat', owner)).plans;
    newsletter = await push([`소식지${u} 만들자`, '진행', `소식지${u} 그만두자`]);
    const sid = randomUUID();
    calendar = await push([`달력${u} 만들자`, `달력${u} 알림도 넣자`], { sid });
    child = await push([`하위${u} 조사`], { sid, extra: { isSidechain: true, agentId: `k${u}` } });
  });
  after(() => api.close());

  test('세션 카드: 사람이 한 말이 보이고 하위 에이전트 · 짧은 승인은 없다', async () => {
    const got = await cards(runToken, `소식지${u} 지금도 해?`);
    assert.equal(got.ok, true, got.body.text);
    assert.deepEqual([got.body.skip, got.body.left], [null, 0]);
    assert.match(got.body.now, /^\d{4}-\d\d-\d\d \([월화수목금토일]\) \d\d:\d\d$/);
    const line = (got.body.text as string)
      .split('\n')
      .find((l) => l.startsWith(`${refOf(got.body, newsletter)} |`));
    assert.match(line ?? '', new RegExp(`회차 3 \\| ★소식지${u} 만들자 / ★소식지${u} 그만두자$`));
    assert.ok(refOf(got.body, calendar));
    assert.equal(refOf(got.body, child), undefined);
  });

  test('글자 예산(F2): 줄이면 싣는 세션이 줄고 요청의 낱말이 나온 세션이 먼저다', async () => {
    const extra = Array.from({ length: 12 }, (_, i) => `다른일${u}${i} 하자`);
    for (const ask of extra) await push([ask]);
    const got = await cards(reader, `소식지${u} 지금도 해?`, { budget: 2000 });
    assert.equal(got.ok, true, got.body.text);
    assert.equal((got.body.refs as Json[]).length, 10);
    assert.ok(refOf(got.body, newsletter), '최근이 아니어도 낱말이 나온 세션');
    assert.ok(got.body.left >= 3);
    assert.match(got.body.text, /목록에 없는 옛 세션 \d+개/);
    assert.equal((await cards(reader, 'x', { budget: 10 })).ok, false);
  });

  test('날짜를 말하면 그날 일한 세션을 싣는다', async () => {
    const got = await cards(runToken, '12월 10일에 뭐 했지');
    assert.equal(got.ok, true, got.body.text);
    assert.ok(refOf(got.body, newsletter) && refOf(got.body, calendar));
  });

  test('회차 카드: 고른 세션만, 번호가 회차를 가리킨다. 남의 세션 id는 빠진다', async () => {
    const got = await cards(runToken, `달력${u}`, { sessions: [calendar, randomUUID()] });
    assert.equal(got.ok, true, got.body.text);
    assert.deepEqual(got.body.refs, [
      { ref: 's1.1', sessionId: calendar, n: 1 },
      { ref: 's1.2', sessionId: calendar, n: 2 },
    ]);
    // 앞서 돈 테스트가 팀에 사람을 남겼으면 이름이 붙는다 (이름은 session-people · team-people 테스트가 본다)
    assert.match(
      got.body.text,
      /^## s1 \((?:[^·\n]+ · )?회차 2\)\ns1\.1 \| (?:\d{4}-)?12-10 \| .*만들자 → .*끝냈어요/,
    );
    assert.equal((await cards(runToken, 'x', { sessions: ['아님'] })).ok, false);
    assert.equal((await cards(pusher, '달력')).ok, false, 'sessions 기기는 읽지 못한다');
  });

  test('chosen: 정한 칸 · 까닭으로 묶고 기록한다. 없는 회차는 거르고 빈 목록은 빈 계획', async () => {
    const pick = (session_id: string, n: number, role: string, why = '') => ({
      session_id,
      n,
      role,
      why,
    });
    const chosen = [
      pick(newsletter, 3, 'now', '그만둔 결정'),
      pick(newsletter, 1, 'ref', '처음 만든 때'),
      pick(newsletter, 99, 'ref'),
      pick(randomUUID(), 1, 'ref'),
    ];
    const plan = await tool(runToken, 'session_plan', { request: '지금도 해?', chosen });
    assert.equal(plan.ok, true, plan.body.text);
    assert.deepEqual(
      (plan.body.picks as Json[]).map((p) => [p.n, p.section, p.via, p.why, p.level]),
      [
        [3, 'now', 'choose', ['그만둔 결정'], 'full'],
        [1, 'ref', 'choose', ['처음 만든 때'], 'full'],
      ],
    );
    assert.equal(plan.body.signals.by, 'model');
    assert.match(plan.body.text, /## 지금 잇는 것\n.*회차 3/);

    const pinned = await tool(runToken, 'session_plan', {
      request: '지금도 해?',
      chosen,
      pins: [calendar, newsletter],
    });
    assert.deepEqual(
      (pinned.body.picks as Json[]).map((p) => [p.sessionId, p.n, p.via]),
      [
        [calendar, 2, 'pin'],
        [newsletter, 3, 'pin'],
        [newsletter, 1, 'choose'],
      ],
      '핀은 맨 위, 세션만 집은 핀은 모델이 먼저 고른 회차',
    );

    const none = await tool(runToken, 'session_plan', { request: '날씨', chosen: [] });
    assert.deepEqual([none.body.picks, none.body.text], [[], '']);
    assert.ok(none.body.planId, '볼 세션이 없다는 답도 기록한다');
    const bad = [{ session_id: calendar, n: 1, role: 'best' }];
    assert.equal((await tool(runToken, 'session_plan', { request: 'x', chosen: bad })).ok, false);

    const log = ok(await api.get(`/api/sessions/uses?chat_id=${chatId}`, owner));
    assert.deepEqual(
      (log.plans as Json[]).map((p) => (p.picks as Json[]).length).sort(),
      [0, 2, 3],
    );
  });

  test('앞 대화(Q1): 가리키기만 하는 말이면 앞 대화의 드문 낱말로 ★를 붙이고, 푼 뜻은 기록에 남는다', async () => {
    const ask = '그건 왜 없앴더라?';
    const line = (body: Json) =>
      (body.text as string).split('\n').find((l) => l.startsWith(`${refOf(body, newsletter)} |`));
    const alone = await cards(runToken, ask);
    assert.doesNotMatch(line(alone.body) ?? '', /★/);
    const got = await cards(runToken, ask, { before: `소식지${u} 지금 어때?\n지웠어요` });
    assert.equal(got.ok, true, got.body.text);
    assert.match(line(got.body) ?? '', new RegExp(`★소식지${u} 만들자`));
    assert.equal((await cards(runToken, ask, { before: 'x'.repeat(1001) })).ok, false);

    const reading = `소식지${u}를 왜 없앴는지`;
    const args = { request: ask, chosen: [], reading };
    const plan = await tool(runToken, 'session_plan', args);
    assert.equal(plan.ok, true, plan.body.text);
    const plans = ok(await api.get(`/api/sessions/uses?chat_id=${chatId}`, owner)).plans as Json[];
    assert.equal(plans.find((p) => p.id === plan.body.planId)?.reading, reading);
    const long = await tool(runToken, 'session_plan', { ...args, reading: 'x'.repeat(201) });
    assert.equal(long.ok, false);
  });

  test('앱이 사람의 도구에 붙이는 계획(F1): 지금 세션은 빼고, 기기와 그 세션의 것으로 남긴다', async () => {
    const mine = randomUUID();
    const now = await push([`여행${u} 짐 싸기`], { sid: mine });
    const client_session = `claude_code:${mine}`;
    const plain = await cards(reader, `여행${u}`);
    assert.ok(refOf(plain.body, now), '세션을 알리지 않으면 보인다');
    const got = await cards(reader, `여행${u}`, { client_session });
    assert.equal(got.ok, true, got.body.text);
    assert.equal(refOf(got.body, now), undefined, '지금 하는 세션은 뺀다');
    assert.ok(refOf(got.body, newsletter));
    const other = await cards(reader, `여행${u}`, { client_session: `codex:${mine}` });
    assert.ok(refOf(other.body, now), '도구가 다르면 다른 세션이다');
    assert.equal((await cards(reader, '진행', { client_session })).body.skip, 'approval');
    assert.equal((await cards(reader, 'x', { client_session: 'cursor:1' })).ok, false);

    const before = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    const chosen = [{ session_id: newsletter, n: 3, role: 'now', why: '그만둔 결정' }];
    const args = { request: '지금도 해?', chosen, client_session };
    const plan = await tool(reader, 'session_plan', args);
    assert.equal(plan.ok, true, plan.body.text);
    assert.ok(plan.body.planId, '앱이 붙인 계획은 남긴다');
    assert.match(plan.body.text, new RegExp(`소식지${u} 그만두자`));
    const [row] = await api.service(Database).sql`
      SELECT task_id, chat_id, device_id, client_session FROM session.plans WHERE id = ${plan.body.planId}`;
    assert.deepEqual(
      [row?.task_id, row?.chat_id, row?.client_session],
      [null, null, client_session],
    );
    assert.ok(row?.device_id);
    const uses = await api.service(Database).sql`
      SELECT session_id, via, task_id FROM session.uses WHERE plan_id = ${plan.body.planId}`;
    assert.deepEqual([...uses], [{ session_id: newsletter, via: 'prompt', task_id: null }]);
    const stats = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    assert.deepEqual(stats, before, 'Moda의 성적 · 배우기에는 섞이지 않는다');
  });

  test('대화에서 뺀 세션은 카드에도 계획에도 없다', async () => {
    const mark = (m: string) =>
      api.request('POST', '/api/sessions/plan-marks', owner, {
        requestId: randomUUID(),
        chatId,
        sessionId: newsletter,
        mark: m,
      });
    assert.equal((await mark('drop')).status, 201);
    assert.equal(refOf((await cards(runToken, `소식지${u}`)).body, newsletter), undefined);
    const chosen = [{ session_id: newsletter, n: 3, role: 'now' }];
    const plan = await tool(runToken, 'session_plan', { request: '소식지', chosen });
    assert.deepEqual(plan.body.picks, []);
    assert.ok(refOf((await cards(reader, `소식지${u}`)).body, newsletter), '그 대화에서만 뺀다');
    assert.equal((await mark('undo')).status, 201);
  });

  test('고르는 방법: 주인만 바꾸고, 점수로 두면 러너에게 카드를 주지 않는다. 성적은 방법마다', async () => {
    const put = (choose: string, who: TestUser | undefined = owner, requestId = randomUUID()) =>
      api.request('POST', '/api/sessions/plan-prefs', who, { requestId, choose });
    const before = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    assert.equal(before.choose, 'model');
    const model = (before.methods as Json[]).find((m) => m.by === 'model') as Json;
    assert.ok(model.plans >= 4 && model.empty >= 2 && model.placed >= 5, JSON.stringify(model));
    assert.equal(before.plans, scored, '칸 몫은 점수로 고른 계획에서만 배운다');

    assert.ok(
      [401, 403].includes(
        (
          await api.request('POST', '/api/sessions/plan-prefs', undefined, {
            requestId: randomUUID(),
            choose: 'score',
          })
        ).status,
      ),
    );
    assert.equal((await put('random')).status, 400);
    const requestId = randomUUID();
    assert.deepEqual(ok(await put('score', owner, requestId), 201), { choose: 'score' });
    assert.equal((await cards(runToken, `소식지${u}`)).body.skip, 'off');
    assert.equal((await cards(reader, `소식지${u}`)).body.skip, null);
    assert.equal(ok(await put('model'), 201).choose, 'model');
    assert.equal(
      ok(await put('score', owner, requestId), 201).choose,
      'model',
      '같은 요청은 한 번',
    );
    assert.equal((await cards(runToken, '응 커밋해줘')).body.skip, 'approval');
  });
});
