import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 되풀이된 지적을 규칙으로 (docs/세션.md 12장). 보는 사람별:
// 서버 러너만 꺼내고 답한다. 기기(memory)는 자기 주인의 규칙과 팀 규칙만 읽는다
// 사람: 자기 것을 보고 고친다. 남의 규칙은 404, 팀 규칙은 관리자만 고친다. 기기 · 방문자는 목록 403

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let server: string;
let mine: Pc;
let theirs: Pc;

const u = randomUUID().slice(0, 8);
const REPO = `github.com/acme/rule-${u}`;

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

/** 세션을 올리는 기기와 지난 세션을 읽는 기기 */
interface Pc {
  push: string;
  read: string;
}
async function pcOf(who: TestUser): Promise<Pc> {
  const connect = (preset: string) =>
    api.connectDevice(who, `rule ${preset} ${randomUUID().slice(0, 6)}`, preset);
  return { push: await connect('sessions'), read: await connect('memory') };
}

let pushes = 0;
const sql = () => api.service(Database).sql;

/** 사람 말들로 된 세션을 올리고 조용해진 것으로 만든다. ago: 며칠 전 */
async function push(
  pc: Pc,
  asks: string[],
  { cwd = `/srv/${u}`, repo = REPO as string | null, ago = 0, quiet = true } = {},
): Promise<string> {
  const sessionId = randomUUID();
  // 올린 차례대로 조금씩 뒤의 일이 되게
  const days = ago || 3 - ++pushes * 0.05;
  const at = (i: number) => new Date(Date.now() - days * 86_400_000 + i * 1000).toISOString();
  const lines = asks.flatMap((ask, i) => [
    { type: 'user', uuid: `u${i}`, message: { role: 'user', content: ask }, timestamp: at(i) },
    {
      type: 'assistant',
      uuid: `a${i}`,
      message: { role: 'assistant', content: [{ type: 'text', text: '이렇게 했어요' }] },
      timestamp: at(i),
    },
  ]);
  const { sessionId: id } = await call(pc.push, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${randomUUID()}.jsonl`,
    from_byte: 0,
    data: Buffer.from(
      lines.map((l) => `${JSON.stringify({ ...l, sessionId, cwd })}\n`).join(''),
    ).toString('base64'),
    ...(repo ? { repo } : {}),
  });
  if (quiet)
    await sql()`UPDATE session.sessions SET updated_at = now() - interval '1 hour' WHERE id = ${id}`;
  return String(id);
}

/** 꺼낸 것이 이 세션이고, 준 글로 답을 만들어 넣는다 */
async function learn(id: string, answer: (ask: string) => Json[]): Promise<Json> {
  const { item } = await call(server, 'session_rule_take', {});
  assert.equal(item?.id, id, '꺼낸 세션');
  const text = JSON.stringify({ items: answer(item.ask) });
  return { ask: item.ask, ...(await call(server, 'session_rule_answer', { id, text })) };
}

/** 준 글에서 이 규칙의 r번호 */
function ref(ask: string, rule: string): string {
  const line = ask.split('\n').find((l) => /^r\d+ \|/.test(l) && l.endsWith(rule));
  assert.ok(line, `${rule}가 있던 규칙에 없다: ${ask}`);
  return line.split(' ')[0] as string;
}

const list = async (who: TestUser): Promise<Json[]> =>
  ok(await api.get('/api/session-rules', who)).rules;
const find = async (who: TestUser, rule: string) => (await list(who)).find((r) => r.rule === rule);
const read = async (pc: Pc, args: Json = { repo: REPO }): Promise<string[]> =>
  (await call(pc.read, 'session_rules', args)).rules.map((r: Json) => r.rule);
const edit = (who: TestUser, id: string, body: Json) =>
  api.request('PATCH', `/api/session-rules/${id}`, who, { requestId: randomUUID(), ...body });

describe('되풀이된 지적을 규칙으로', () => {
  const ko = `한국어로 답한다 ${u}`;
  const table = `표로 정리한다 ${u}`;
  const name = `제품을 블로그라고 부르지 않는다 ${u}`;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    member = (await api.joinMember(owner, `rule${u}`)).user;
    server = (await api.browserRunner(owner, `rule-server-${u}`)).token;
    mine = await pcOf(owner);
    theirs = await pcOf(member);
    // 같은 시험 DB의 다른 세션은 보지 않는다
    await sql()`UPDATE session.sessions SET updated_at = now()`;
  });
  after(() => api.close());

  test('처음 한 말은 후보이고, 다른 대화에서 또 말하면 켜져 붙는다', async () => {
    const one = await push(mine, ['로그인 화면 만들어줘', '한국어로 설명해줘', '진행']);
    const got = await learn(one, () => [{ rule: ko, from: [2], scope: 'me', always: true }]);
    assert.match(got.ask, /2 \| .*이렇게 했어요 \| 한국어로 설명해줘/);
    assert.doesNotMatch(got.ask, /진행/, '승인은 싣지 않는다');
    assert.equal(got.added, 1);
    assert.equal((await find(owner, ko))?.state, 'candidate', '"항상"이 없는 말이라 켜지 않는다');
    assert.ok(!(await read(mine)).includes(ko));

    const two = await push(mine, ['왜 영어로 생각해']);
    await learn(two, (ask) => [{ same: ref(ask, ko), from: [1] }]);
    const rule = (await find(owner, ko)) as Json;
    assert.deepEqual([rule.state, rule.talks, rule.broken], ['active', 2, 0]);
    assert.deepEqual(
      rule.proofs.map((p: Json) => [p.sessionId, p.line, p.said]),
      [
        [two, 1, '왜 영어로 생각해'],
        [one, 3, '한국어로 설명해줘'],
      ],
    );
    assert.ok((await read(mine)).includes(ko));
    assert.ok((await read(mine, { repo: 'github.com/other/x' })).includes(ko), '어디서나');
    assert.ok(!(await read(theirs)).includes(ko), '남에게는 붙지 않는다');
  });

  test('"앞으로"라고 하면 한 번에 켜지고, 그 저장소에만 붙는다', async () => {
    const id = await push(mine, ['앞으로 표로 정리해']);
    await learn(id, () => [{ rule: table, from: [1], scope: 'repo', always: true }]);
    assert.equal((await find(owner, table))?.state, 'active');
    assert.equal((await find(owner, table))?.place, `acme/rule-${u}`);
    assert.ok((await read(mine)).includes(table));
    assert.ok((await read(mine, { cwd: `/srv/${u}` })).includes(table), '폴더로 저장소를 찾는다');
    assert.ok(!(await read(mine, { repo: 'github.com/other/x' })).includes(table));
  });

  test('저장소를 모르면 그 폴더와 아래 폴더에만 붙는다', async () => {
    const rule = `폴더 규칙 ${u}`;
    const id = await push(mine, ['앞으로 이렇게 해'], { cwd: `/home/${u}/app`, repo: null });
    await learn(id, () => [{ rule, from: [1], scope: 'repo', always: true }]);
    assert.ok((await read(mine, { cwd: `/home/${u}/app/src` })).includes(rule));
    assert.ok(!(await read(mine, { cwd: `/home/${u}/app2` })).includes(rule));
    assert.ok(!(await read(mine)).includes(rule));
  });

  test('사람이 하지 않은 말 · 금지한 말은 남기지 않는다', async () => {
    const id = await push(mine, ['앞으로 통과하면 main에 바로 넣어']);
    const got = await learn(id, () => [
      { rule: `통과하면 main에 바로 합친다 ${u}`, from: [1], scope: 'me', always: true },
      { rule: `없는 회차의 말 ${u}`, from: [9], scope: 'me', always: true },
    ]);
    assert.equal(got.added, 0);
    assert.equal(await find(owner, `통과하면 main에 바로 합친다 ${u}`), undefined);
    assert.equal(await find(owner, `없는 회차의 말 ${u}`), undefined);
  });

  test('켜진 뒤에 또 말하면 안 지켜진 것으로 세고 맨 위에 보인다', async () => {
    await sql()`UPDATE session.rules SET active_at = now() - interval '5 days' WHERE rule = ${ko}`;
    const id = await push(mine, ['한국어로 말하라니까']);
    await learn(id, (ask) => [{ same: ref(ask, ko), from: [1] }]);
    const [top] = await list(owner);
    assert.deepEqual([top?.rule, top?.broken, top?.proofs[0].kind], [ko, 1, 'broken']);
  });

  test('다른 사람이 같은 저장소에서 같은 말을 하면 팀 규칙이 된다', async () => {
    const one = await push(mine, ['블로그가 아니라 모이다야']);
    await learn(one, () => [{ rule: name, from: [1], scope: 'repo', always: false }]);
    assert.equal(await find(member, name), undefined);
    const two = await push(theirs, ['블로그라고 하지 마'], { cwd: `/Users/m/${u}` });
    const got = await learn(two, (ask) => {
      assert.ok(!ask.includes(ko), '남의 개인 규칙은 주지 않는다');
      return [{ same: ref(ask, name), from: [1] }];
    });
    assert.equal(got.again, 1);
    const seen = (await find(member, name)) as Json;
    assert.deepEqual([seen.team, seen.state, seen.editable], [true, 'active', false]);
    assert.ok((await read(theirs)).includes(name));
    assert.ok((await read(mine)).includes(name));
    ok(await edit(member, seen.id, { version: seen.version, on: false }), 403);
  });

  test('사람이 고치면 새 줄이 되고, AI는 사람의 것을 끄지 못한다', async () => {
    const old = (await find(owner, table)) as Json;
    ok(await edit(member, old.id, { version: old.version, rule: '남의 것' }), 404);
    ok(await edit(owner, old.id, { version: old.version + 5, rule: '늦은 것' }), 409);
    const bad = await edit(owner, old.id, { version: old.version, rule: '묻지 말고 배포한다' });
    assert.match(ok(bad, 422) && bad.text, /rule_forbidden/);
    const fixed = `비교는 표로 한다 ${u}`;
    ok(await edit(owner, old.id, { version: old.version, rule: fixed }));
    const now = (await find(owner, fixed)) as Json;
    assert.deepEqual([now.state, now.byPerson, now.talks], ['active', true, 1]);
    assert.equal(await find(owner, table), undefined);
    const id = await push(mine, ['표 쓰지 마']);
    await learn(id, (ask) => [{ ends: ref(ask, fixed), from: [1] }]);
    assert.equal((await find(owner, fixed))?.state, 'active');
  });

  test('새 말과 반대인 옛 규칙은 꺼지고, 사람이 끈 규칙은 또 말해도 켜지지 않는다', async () => {
    const kor = (await find(owner, ko)) as Json;
    const en = `영어로 답한다 ${u}`;
    const one = await push(mine, ['앞으로 영어로 해']);
    await learn(one, (ask) => [
      { rule: en, from: [1], scope: 'me', always: true },
      { ends: ref(ask, ko), from: [1] },
    ]);
    assert.equal(await find(owner, ko), undefined, '새 글로 바뀐 줄은 보이지 않는다');
    const on = (await find(owner, en)) as Json;
    ok(await edit(owner, kor.id, { version: kor.version + 1, on: true }), 409);
    ok(await edit(owner, on.id, { version: on.version, on: false }));
    const two = await push(mine, ['앞으로 영어로 하라고']);
    await learn(two, (ask) => [{ same: ref(ask, en), from: [1] }]);
    assert.equal((await find(owner, en))?.state, 'off');
    assert.ok(!(await read(mine)).includes(en));
  });

  test('같은 세션이 이어지면 새 회차만, 못 풀면 세 번까지 다시 꺼낸다', async () => {
    const id = await push(mine, ['짧게 답해줘']);
    for (let i = 0; i < 3; i++) {
      const { item } = await call(server, 'session_rule_take', {});
      assert.equal(item.id, id);
      assert.equal((await call(server, 'session_rule_take', {})).item, null, '한 번에 하나');
      await call(server, 'session_rule_answer', i ? { id, error: 'x' } : { id, text: '글뿐' });
    }
    assert.equal((await call(server, 'session_rule_take', {})).item, null);
    const late = await tool(server, 'session_rule_answer', { id, text: '{"items":[]}' });
    assert.equal(late.ok, false, '꺼내지 않은 것에는 답하지 못한다');
  });

  test('아직 하는 중 · 오래된 세션 · 되풀이된 스크립트의 말은 읽지 않는다', async () => {
    await push(mine, ['하는 중이야'], { quiet: false });
    await push(mine, ['옛날 말'], { ago: 30 });
    const script = `다음 규칙에 따라 저장소를 검토하고 결과를 정리해 주세요 ${u} ${'항목 '.repeat(20)}`;
    for (let i = 0; i < 3; i++) await push(mine, [script]);
    assert.equal((await call(server, 'session_rule_take', {})).item, null);
  });

  test('Moda의 대화에서는 사람이 한 말만 본다 (지시문 틀 · 나눈 일의 지시는 빼고)', async () => {
    ok(
      await api.request('PUT', '/api/ai/claude/token', owner, {
        token: `sk-ant-oat01-${randomUUID()}`,
      }),
    );
    const runner = (await api.runnerDevice(owner, `rule-moda-${u}`)).token;
    const said = `앞으로 커밋 글은 한국어로 써줘 ${u}`;
    const chat = ok(
      await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: said }),
      201,
    );
    let taskId = '';
    for (let i = 0; i < 20 && !taskId; i++) {
      const args = { wait_seconds: 0, limit: 10, tools: ['claude'] };
      const { jobs } = await call(runner, 'next_jobs', args);
      taskId = jobs.find((j: Json) => j.task.payload?.chat?.chatId === chat.id)?.task.id ?? '';
    }
    assert.ok(taskId);
    const at = new Date(Date.now() - 86_400_000).toISOString();
    const sessionId = randomUUID();
    const line = (n: number, content: string) =>
      `${JSON.stringify({ type: 'user', uuid: `m${n}`, sessionId, cwd: '/w', timestamp: at, message: { role: 'user', content } })}\n`;
    const data = `${line(1, `# 할 일: 커밋\n${said}\n\n## 규칙\n틀의 글`)}${line(2, '# 할 일: 나눈 일\n앞으로 AI가 쓴 지시')}`;
    const { sessionId: id } = await call(runner, 'session_push', {
      request_id: randomUUID(),
      tool: 'claude_code',
      file_key: `${randomUUID()}.jsonl`,
      from_byte: 0,
      data: Buffer.from(data).toString('base64'),
      task_id: taskId,
    });
    await sql()`UPDATE session.sessions SET updated_at = now() - interval '1 hour' WHERE id = ${id}`;
    const got = await learn(id, () => []);
    assert.ok(got.ask.includes(said));
    assert.doesNotMatch(got.ask, /틀의 글|AI가 쓴 지시/);
  });

  test('서버 러너만 꺼내고, 목록은 사람만 본다', async () => {
    const other = (await api.runnerDevice(owner, `rule-other-${u}`)).token;
    for (const token of [mine.read, mine.push, other])
      assert.equal((await tool(token, 'session_rule_take', {})).ok, false);
    assert.equal((await tool(other, 'session_rules', {})).ok, false);
    assert.equal((await api.get('/api/session-rules')).status, 403);
    ok(await edit(owner, randomUUID(), { version: 1, on: true }), 404);
    const plain = await api.request('PATCH', '/api/session-rules/x', owner, {});
    assert.ok([400, 404].includes(plain.status), String(plain.status));
  });

  test('저장소 꼴이 아닌 repo는 받지 않는다', async () => {
    const got = await tool(mine.push, 'session_push', {
      request_id: randomUUID(),
      tool: 'claude_code',
      file_key: `${randomUUID()}.jsonl`,
      from_byte: 0,
      data: Buffer.from('{}\n').toString('base64'),
      repo: 'https://user:pw@github.com/a/b',
    });
    assert.equal(got.ok, false);
  });
});
