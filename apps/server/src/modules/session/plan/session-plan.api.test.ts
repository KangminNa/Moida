import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';

// context 계획 C2 (docs/세션.md 10장). 보는 사람별:
// 작업 토큰(Moda): session_plan · session_related를 부르고, 부른 계획과 session_read한 구간이 기록된다 (대화는 토큰에서)
// memory 기기(사람의 AI 도구): 같은 도구를 부르지만 기록하지 않는다. sessions 기기: 부르지 못한다
// 주인: GET api/sessions/uses?chat_id=. 화면의 줄 읽기(:id/lines)는 기록하지 않는다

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
  opts: {
    sid?: string;
    at?: string;
    extra?: Json;
    call?: { name: string; input: Json; result: string };
  } = {},
): Promise<string> {
  const sid = opts.sid ?? randomUUID();
  const call = opts.call ?? {
    name: 'Edit',
    input: { file_path: `/srv/plan/src/${file}` },
    result: '고쳤어요',
  };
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
    rec('p2', 'assistant', [{ type: 'tool_use', id: 'e1', name: call.name, input: call.input }]),
    rec('p3', 'user', [{ type: 'tool_result', tool_use_id: 'e1', content: call.result }]),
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
const rare = `rare${u}.ts`;
const common = `common${u}.ts`;
const word = `zebra${u}`;

describe('context 계획 (C2)', () => {
  let rareId: string;
  let rareTwin: string;
  let wordId: string;
  const commons: string[] = [];

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    const runner = (await api.runnerDevice(owner, 'c2-runner')).token;
    pusher = await device('C2 세션 기기', ['sessions']);
    reader = await device('C2 지난 세션 읽기', ['memory']);
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '지난 작업 이어서',
      }),
      201,
    );
    chatId = String(chat.id);
    runToken = String((await lease(runner, chatId)).run_token);

    rareId = await pushSession(rare, '드문 파일');
    rareTwin = await pushSession(rare, '드문 파일 다시');
    for (let i = 0; i < 4; i++) commons.push(await pushSession(common, `흔한 파일 ${i}`));
    wordId = await pushSession(`other${u}.ts`, word);
  });
  after(() => api.close());

  test('session_plan: 대상 · 낱말로 고르고, 드문 대상이 흔한 대상보다 앞', async () => {
    const plan = await tool(reader, 'session_plan', {
      request: `${common}이랑 ${rare} 고친 거 이어서`,
    });
    assert.equal(plan.ok, true, plan.body.text);
    assert.equal(plan.body.planId, null, 'memory 기기는 기록하지 않는다');
    const picks = plan.body.picks as Json[];
    const order = picks.map((p) => p.sessionId);
    assert.ok(order.includes(rareId) && order.includes(commons[0]));
    const lastRare = Math.max(order.indexOf(rareId), order.indexOf(rareTwin));
    const firstCommon = Math.min(...commons.map((c) => order.indexOf(c)));
    assert.ok(lastRare < firstCommon, `드문 대상이 먼저: ${JSON.stringify(order)}`);
    const top = picks[0];
    assert.deepEqual([top?.n, top?.from, top?.to, top?.state], [1, 1, 3, 'resolved']);
    assert.ok(((top?.why ?? []) as string[]).some((w) => w.startsWith('file:src/rare')));
    assert.match(String(plan.body.text), /session_id=/);
    assert.ok(String(plan.body.text).length <= 4000);

    const words = await tool(reader, 'session_plan', {
      request: '그거 어떻게 했지',
      terms: [word],
    });
    assert.equal(words.ok, true, words.body.text);
    assert.equal((words.body.picks as Json[])[0]?.sessionId, wordId);
    assert.ok(
      (((words.body.picks as Json[])[0]?.why ?? []) as string[]).some((w) => w.startsWith('낱말')),
    );

    const none = await tool(reader, 'session_plan', { request: `없는말${u}` });
    assert.deepEqual([none.body.picks, none.body.text], [[], '']);
  });

  test('데스크톱 일: 앱 · 상대로 다시 찾고, 읽은 대화 글은 정리본에 없다 (V4)', async () => {
    const [app, person, secret] = [`talk${u}`, `민준${u}`, `비밀${u}`];
    const run = { app, with: person, read: `${person}: ${secret}`, done: true, turns: 2 };
    const id = await pushSession(`desk${u}.ts`, '메신저', {
      call: {
        name: 'mcp__pc__pc_do',
        input: { goal: '최근 대화를 읽는다' },
        result: JSON.stringify({ status: 'done', result: { outputs: [run] } }),
      },
    });
    const first = async (request: string, targets: string[] = []) => {
      const plan = await tool(reader, 'session_plan', { request, targets });
      assert.equal(plan.ok, true, plan.body.text);
      return ((plan.body.picks as Json[])[0]?.sessionId as string | undefined) ?? null;
    };
    assert.equal(await first('메신저 답장', [`app:${app}/${person}`]), id, '그 상대');
    assert.equal(await first('이어서', [`app:${app}`]), id, '그 앱의 누구든');
    assert.equal(await first(`${person}한테 뭐라고 했지`), id, '말 속의 이름');
    assert.equal(await first(secret), null, '읽은 글로는 찾을 수 없다');

    const trail = await tool(reader, 'session_trail', { target: `app:${app}` });
    assert.equal(trail.ok, true, trail.body.text);
    assert.ok(JSON.stringify(trail.body).includes(id));
    const lines = JSON.stringify(ok(await api.get(`/api/sessions/${id}/lines?from_seq=1`, owner)));
    assert.ok(lines.includes(`[앱 ${app} · 상대 ${person}] 끝남`));
    assert.ok(!lines.includes(secret));
  });

  test('작업 토큰: 계획 · 지시문 회차 · 읽은 구간을 기록, 화면 읽기는 기록하지 않음', async () => {
    const plan = await tool(runToken, 'session_plan', { request: `${rare} 이어서` });
    assert.equal(plan.ok, true, plan.body.text);
    assert.ok(plan.body.planId);

    const read = await tool(runToken, 'session_read', {
      session_id: wordId,
      from_seq: 1,
      to_seq: 2,
    });
    assert.equal(read.ok, true, read.body.text);
    ok(await api.get(`/api/sessions/${wordId}/lines?from_seq=1`, owner));

    const log = ok(await api.get(`/api/sessions/uses?chat_id=${chatId}`, owner));
    assert.deepEqual(
      (log.plans as Json[]).map((p) => [p.id, p.request]),
      [[plan.body.planId, `${rare} 이어서`]],
    );
    const uses = log.uses as Json[];
    const prompts = uses.filter((x) => x.via === 'prompt');
    assert.equal(prompts.length, (plan.body.picks as Json[]).length);
    assert.ok(prompts.some((x) => x.sessionId === rareId));
    assert.deepEqual(
      uses.filter((x) => x.via === 'read').map((x) => [x.sessionId, x.from, x.to]),
      [[wordId, 1, 2]],
    );
  });

  test('이어진 세션: 같은 드문 대상 · 같은 대화에서 읽힌 것', async () => {
    // 같은 대화에서 rareId도 읽으면 wordId와 read로 잇는다
    assert.equal(
      (await tool(runToken, 'session_read', { session_id: rareId, from_seq: 1 })).ok,
      true,
    );
    const related = await tool(reader, 'session_related', { session_id: rareId });
    assert.equal(related.ok, true, related.body.text);
    const rows = related.body.related as Json[];
    const twin = rows.find((r) => r.sessionId === rareTwin);
    assert.ok(
      twin?.reasons.some((r: string) => r.startsWith('file:src/rare')),
      JSON.stringify(rows),
    );
    const viaRead = rows.find((r) => r.sessionId === wordId);
    assert.deepEqual(viaRead?.reasons, ['read']);
    assert.ok(!rows.some((r) => commons.includes(r.sessionId)), '겹친 대상이 없으면 잇지 않는다');

    const outline = await tool(reader, 'session_outline', { session_id: rareId });
    assert.ok((outline.body.related as Json[]).some((r) => r.sessionId === rareTwin));
    const none = await tool(reader, 'session_related', { session_id: randomUUID() });
    assert.equal(none.ok, false, '없는 세션');
  });

  test('관계로 넓히기 (C3a): 부모 · 나중에 고침 · 비슷한 질문', async () => {
    // 부모 세션의 말로 찾으면 하위 에이전트 세션이 퍼져 들어온다
    const parentSid = randomUUID();
    const parent = await pushSession(`parent${u}.ts`, `kiwi${u}`, { sid: parentSid });
    const child = await pushSession(`child${u}.ts`, '하위 분석', {
      sid: parentSid,
      extra: { isSidechain: true, agentId: `c${u}` },
    });
    const fam = await tool(reader, 'session_plan', { request: '그거', terms: [`kiwi${u}`] });
    assert.equal(fam.ok, true, fam.body.text);
    const famPicks = fam.body.picks as Json[];
    assert.equal(famPicks[0]?.sessionId, parent);
    assert.equal(famPicks[0]?.via, 'direct');
    const kid = famPicks.find((p) => p.sessionId === child);
    assert.equal(kid?.via, 'spread', JSON.stringify(famPicks));
    assert.deepEqual([kid?.link?.sessionId, kid?.link?.edge], [parent, 'parent']);
    assert.ok(((kid?.why ?? []) as string[]).some((w) => w.startsWith('부모·자식 세션')));

    // 같은 드문 파일을 나중에 다시 고친 회차가 있으면 옛 회차는 깎이고 나중 회차가 들어온다
    const old = await pushSession(`late${u}.ts`, `mango${u}`, { at: '2026-12-01T00:00:00Z' });
    const newer = await pushSession(`late${u}.ts`, '다시 손봄', { at: '2026-12-15T00:00:00Z' });
    const late = await tool(reader, 'session_plan', { request: '그거', terms: [`mango${u}`] });
    const latePicks = late.body.picks as Json[];
    const was = latePicks.find((p) => p.sessionId === old);
    assert.deepEqual(was?.staleBy, { sessionId: newer, n: 1 }, JSON.stringify(latePicks));
    assert.ok(
      ((was?.why ?? []) as string[]).some((w) => w.startsWith(`나중에 바뀜 file:src/late${u}`)),
    );
    const now = latePicks.find((p) => p.sessionId === newer);
    assert.deepEqual([now?.via, now?.link?.edge], ['spread', 'later']);
    assert.match(String(late.body.text), /나중에 바뀜 → session_id=/);
    assert.deepEqual([was?.section, was?.level], ['ref', 'card']);
    assert.equal(now?.section, 'now');

    // 드문 낱말을 둘 이상 함께 가진 질문은 비슷한 질문으로 잇는다
    const a = await pushSession(`aa${u}.ts`, `plum${u} pear${u} fig${u} 설계`);
    const b = await pushSession(`bb${u}.ts`, `plum${u} pear${u} 정리`);
    const ask = await tool(reader, 'session_plan', { request: '그거', terms: [`fig${u}`] });
    const askPicks = ask.body.picks as Json[];
    assert.equal(askPicks[0]?.sessionId, a);
    assert.equal(askPicks.find((p) => p.sessionId === b)?.link?.edge, 'ask');
    const rel = await tool(reader, 'session_related', { session_id: a });
    const twin = (rel.body.related as Json[]).find((r) => r.sessionId === b);
    assert.ok(
      twin?.reasons.some((r: string) => r.startsWith('ask:')),
      JSON.stringify(twin),
    );
    const kin = await tool(reader, 'session_related', { session_id: parent });
    const kinRow = (kin.body.related as Json[]).find((r) => r.sessionId === child);
    assert.ok(kinRow?.reasons.includes('parent'), JSON.stringify(kin.body.related));
  });

  test('칸 · 분량으로 묶기 (C3b): 칸 머리, 원문 발췌, 일 종류 예산, 예산 밖은 기록하지 않음', async () => {
    const plan = await tool(reader, 'session_plan', { request: `${rare} 이어서` });
    assert.equal(plan.ok, true, plan.body.text);
    assert.deepEqual([plan.body.pack.for, plan.body.pack.budget], ['chat', 4000]);
    const text = String(plan.body.text);
    assert.ok(text.length <= 4000);
    assert.match(text, /^## (지금 잇는 것|정한 것|비슷한 것|참고)$/m);
    const picks = plan.body.picks as Json[];
    assert.ok(picks.every((p) => ['now', 'decided', 'similar', 'ref'].includes(p.section)));
    assert.equal(picks[0]?.level, 'raw', JSON.stringify(picks[0]));
    assert.match(text, /물음\(원문\): 드문 파일/);
    assert.match(text, /마지막 답: 드문 파일/);
    const code = await tool(reader, 'session_plan', { request: `${rare} 이어서`, for: 'code' });
    assert.deepEqual([code.body.pack.for, code.body.pack.budget], ['code', 5000]);

    const before = (
      ok(await api.get(`/api/sessions/uses?chat_id=${chatId}`, owner)).uses as Json[]
    ).filter((x) => x.via === 'prompt').length;
    const tight = await tool(runToken, 'session_plan', {
      request: '그거',
      terms: ['파일'],
      budget: 500,
    });
    assert.equal(tight.ok, true, tight.body.text);
    assert.ok(String(tight.body.text).length <= 500);
    const tightPicks = tight.body.picks as Json[];
    const placed = tightPicks.filter((p) => p.level !== null).length;
    assert.ok(
      placed > 0 && placed < tightPicks.length,
      JSON.stringify(tightPicks.map((p) => p.level)),
    );
    const after = (
      ok(await api.get(`/api/sessions/uses?chat_id=${chatId}`, owner)).uses as Json[]
    ).filter((x) => x.via === 'prompt').length;
    assert.equal(after - before, placed, '묶음 글에 든 회차만 지시문 회차로 남긴다');

    const bad = await tool(reader, 'session_plan', { request: 'x', for: 'mail' });
    assert.equal(bad.ok, false);
  });

  test('배우기 (C3c): 읽힌 칸의 몫이 늘고, 말 → 대상 사전으로 고른다', async () => {
    const first = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    assert.equal(first.learned, false);
    assert.deepEqual(
      (first.sections as Json[]).map((x) => [x.section, x.base]),
      [
        ['now', 0.4],
        ['decided', 0.25],
        ['similar', 0.2],
        ['ref', 0.15],
      ],
    );

    // 같은 일에서 여러 번 계획하고, 한 칸의 회차를 Moda가 읽는다
    const plans: Json[] = [];
    for (let i = 0; i < 15; i++) {
      const p = await tool(runToken, 'session_plan', { request: '그거', terms: ['파일'] });
      assert.equal(p.ok, true, p.body.text);
      plans.push(p.body);
      const stats = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
      if ((stats.sections as Json[]).reduce((n, x) => n + x.placed, 0) >= 40) break;
    }
    const placed = ((plans.at(-1)?.picks ?? []) as Json[]).filter((p) => p.level !== null);
    const section = (placed.find((p) => p.section !== 'now') ?? placed[0])?.section as string;
    for (const p of placed.filter((x) => x.section === section)) {
      const r = await tool(runToken, 'session_read', {
        session_id: p.sessionId,
        from_seq: p.from,
        to_seq: p.to,
      });
      assert.equal(r.ok, true, r.body.text);
    }
    const stats = ok(await api.get('/api/sessions/plan-stats?for=chat', owner));
    assert.equal(stats.learned, true, JSON.stringify(stats.sections));
    const row = (stats.sections as Json[]).find((x) => x.section === section) as Json;
    assert.ok(row.read > 0 && row.share > row.base, JSON.stringify(stats.sections));
    const sum = (stats.sections as Json[]).reduce((n, x) => n + x.share, 0);
    assert.ok(Math.abs(sum - 1) < 0.01);
    assert.ok(stats.plans >= plans.length);
    assert.equal(typeof stats.reads.outside, 'number');

    const next = await tool(runToken, 'session_plan', { request: '그거', terms: ['파일'] });
    assert.equal(next.body.pack.learned, true);
    assert.ok(next.body.pack.shares[section] > row.base);
    const code = ok(await api.get('/api/sessions/plan-stats?for=code', owner));
    assert.equal(code.learned, false, '일 종류마다 따로 센다');

    // 사전: 낱말과 대상이 세 회차 · 세 세션에서 함께 나온다. 파일 이름 없이 낱말만으로 물어도 그 대상이 까닭에 든다
    const kiwi = `kiwi${u}`;
    const pay = `pay${u}.ts`;
    for (let i = 0; i < 3; i++) await pushSession(pay, kiwi);
    const lex = await tool(reader, 'session_plan', { request: `${kiwi} 다시 봐 줘` });
    assert.equal(lex.ok, true, lex.body.text);
    const entry = `사전: ${kiwi} → file:src/${pay}`;
    assert.ok(
      (lex.body.signals.lexicon as string[]).includes(entry),
      JSON.stringify(lex.body.signals),
    );
    assert.ok(
      (lex.body.picks as Json[]).some((p) => (p.why as string[]).includes(entry)),
      JSON.stringify((lex.body.picks as Json[]).map((p) => p.why)),
    );
    const named = await tool(reader, 'session_plan', { request: `${kiwi} src/${pay} 다시 봐 줘` });
    assert.ok(
      !(named.body.signals.lexicon as string[]).includes(entry),
      '질문에 이미 있는 대상은 사전으로 더하지 않는다',
    );
    const shown = ok(await api.get('/api/sessions/plan-stats', owner));
    assert.ok(
      (shown.lexicon as Json[]).some((l) => l.word === kiwi && l.target === `file:src/${pay}`),
      JSON.stringify(shown.lexicon),
    );

    assert.equal((await api.get('/api/sessions/plan-stats')).status, 403);
    assert.equal((await api.get('/api/sessions/plan-stats?for=mail', owner)).status, 400);
  });

  test('권한 · 모양', async () => {
    const denied = await tool(pusher, 'session_plan', { request: '아무거나' });
    assert.equal(denied.ok, false, 'sessions 기기는 고르지 못한다');
    const empty = await tool(reader, 'session_plan', { request: '  ' });
    assert.equal(empty.ok, false);
    const bad = await tool(reader, 'session_plan', { request: 'x', targets: ['rare.ts'] });
    assert.equal(bad.ok, false, '대상은 종류:열쇠');
    assert.equal((await api.get('/api/sessions/uses', owner)).status, 400);
    assert.equal((await api.get(`/api/sessions/uses?chat_id=${chatId}`)).status, 403);
  });
});
