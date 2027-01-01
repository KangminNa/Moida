import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';

// 누구의 세션인지 (A1, docs/세션.md 11장). 보는 사람별:
// 관리자 · 팀원의 memory 기기: 서로의 세션을 이름과 함께 찾고 읽는다. 자기 것에는 (나). 메일은 어디에도 없다
// 혼자 쓰는 서버에서는 이름을 붙이지 않는다 (session-choose.api.test.ts의 카드 줄이 지킨다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;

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

/** 회차마다 파일 하나를 고치는 세션. day: 12월 며칠 */
async function push(token: string, day: number, asks: string[], file: string): Promise<string> {
  const sessionId = randomUUID();
  const rec = (uuid: string, type: string, content: unknown, i: number) =>
    JSON.stringify({
      sessionId,
      cwd: '/srv/people',
      type,
      uuid,
      timestamp: `2026-12-${day}T0${i}:00:00Z`,
      message: { role: type, content },
    });
  const input = { file_path: `/srv/people/${file}` };
  const lines = asks.flatMap((ask, i) => [
    rec(`u${i}`, 'user', ask, i),
    rec(`w${i}`, 'assistant', [{ type: 'tool_use', id: `t${i}`, name: 'Edit', input }], i),
    rec(`r${i}`, 'user', [{ type: 'tool_result', tool_use_id: `t${i}`, content: '고침' }], i),
    rec(`a${i}`, 'assistant', [{ type: 'text', text: `${ask} 끝냈어요` }], i),
  ]);
  const pushed = await call(token, 'session_push', {
    request_id: randomUUID(),
    tool: 'claude_code',
    file_key: `${randomUUID()}.jsonl`,
    from_byte: 0,
    data: Buffer.from(lines.map((l) => `${l}\n`).join('')).toString('base64'),
  });
  return String(pushed.sessionId);
}

const u = randomUUID().slice(0, 8);
const file = `pay-${u}.ts`;

describe('누구의 세션인지 (A1)', () => {
  let mine: string;
  let yours: string;
  let admin: string;
  let minsu: string;
  /** 민수의 이름 (같은 시험 DB에 다른 시험의 팀원이 있어도 하나뿐이게) */
  const name = `민수${u}`;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    const member = await api.joinMember(owner, name);
    const scoped = async (who: TestUser, preset: string) =>
      api.connectDevice(who, `A1 ${preset} ${randomUUID().slice(0, 6)}`, preset);
    admin = await scoped(owner, 'memory');
    minsu = await scoped(member.user, 'memory');
    mine = await push(await scoped(owner, 'sessions'), 10, [`결제${u} 환불 만들자`], file);
    yours = await push(
      await scoped(member.user, 'sessions'),
      12,
      [`결제${u} 환불 빼자`, `결제${u} 문구 고치자`],
      file,
    );
  });
  after(() => api.close());

  const lineOf = (body: Json, id: string) => {
    const ref = (body.refs as Json[]).find((r) => r.sessionId === id)?.ref;
    return (body.text as string).split('\n').find((l) => l.startsWith(`${ref} |`)) ?? '';
  };

  test('카드 · 이력 · 줄 읽기에 이름이 붙고, 자기 것은 (나)다. 메일은 없다', async () => {
    const cards = await call(admin, 'session_cards', { request: `결제${u}` });
    assert.match(lineOf(cards, yours), new RegExp(`\\| ${name} \\| (\\d{4}-)?12-12 \\|`));
    assert.match(lineOf(cards, mine), /\| [^|]+\(나\) \| (\d{4}-)?12-10 \|/);
    const his = await call(minsu, 'session_cards', { request: `결제${u}` });
    assert.match(lineOf(his, yours), new RegExp(`\\| ${name}\\(나\\) \\|`));
    assert.doesNotMatch(lineOf(his, mine), /\(나\)/);

    const turns = await call(admin, 'session_cards', { request: 'x', sessions: [yours] });
    assert.match(turns.text, new RegExp(`^## s1 \\(${name} · 회차 2\\)`));
    const trail = await call(admin, 'session_trail', { target: `file:${file}` });
    assert.deepEqual(
      (trail.events as Json[]).map((e) => [e.sessionId, e.person === name]),
      [
        [yours, true],
        [yours, true],
        [mine, false],
      ],
    );
    const lines = await call(admin, 'session_read', { session_id: yours, from_seq: 1 });
    assert.equal(lines.person, name);
    assert.doesNotMatch(JSON.stringify([cards, his, turns, trail, lines]), /@example\.com/);
  });

  test('사람으로 좁힌다. 같은 이름이 여럿이거나 없으면 고를 이름을 알려 준다', async () => {
    const only = async (token: string, person: string) => {
      const got = await call(token, 'session_cards', { request: `결제${u}`, person });
      return (got.refs as Json[]).map((r) => r.sessionId);
    };
    assert.deepEqual(await only(admin, name), [yours]);
    assert.deepEqual(await only(minsu, 'me'), [yours]);
    const admins = await only(admin, 'me');
    assert.ok(admins.includes(mine) && !admins.includes(yours));

    const find = (person: string) => tool(admin, 'session_cards', { request: `결제${u}`, person });
    const none = await find(`없는사람${u}`);
    assert.equal(none.ok, false);
    assert.match(none.body.text, new RegExp(`없는 사람이에요.*${name}`));

    await api.joinMember(owner, name);
    const two = await find(name);
    assert.equal(two.ok, false);
    assert.match(two.body.text, new RegExp(`${name} 1, ${name} 2`));
    assert.deepEqual(await only(admin, `${name} 1`), [yours]);
    assert.deepEqual(await only(admin, `${name} 2`), []);
  });

  test('직접 고른 옛 회차: 글은 그대로 주고, 나중에 바뀐 자리와 이름을 붙인다', async () => {
    const read = (token: string) =>
      call(token, 'session_plan', {
        request: '환불 어떻게 했지',
        chosen: [{ session_id: mine, n: 1, role: 'now' }],
        client_session: `claude_code:${randomUUID()}`,
      });
    const got = await read(minsu);
    assert.deepEqual(got.picks[0].staleBy, { sessionId: yours, n: 2 });
    assert.equal(got.picks[0].level, 'full');
    assert.match(got.text, new RegExp(`나중에 바뀜 → session_id=${yours} 회차 2`));
    assert.match(got.text, new RegExp(`결제${u} 환불 만들자 끝냈어요`));

    // 보내지 않기로 한 세션이면 바뀐 자리도 알리지 않는다 (F3)
    const plan = await call(admin, 'session_plan', {
      request: `결제${u}`,
      chosen: [{ session_id: yours, n: 2, role: 'now' }],
      client_session: `claude_code:${randomUUID()}`,
    });
    await call(admin, 'session_share_mark', {
      request_id: randomUUID(),
      plan_id: plan.planId,
      session_id: yours,
      n: 2,
      mark: 'withhold',
    });
    const after = await read(minsu);
    assert.equal(after.picks[0].staleBy, null);
    assert.doesNotMatch(JSON.stringify(after), new RegExp(yours));
    // 같은 DB를 쓰는 다른 시험에 막은 세션을 남기지 않는다
    const undo = { requestId: randomUUID(), sessionId: yours };
    ok(await api.request('POST', '/api/sessions/share-undo', owner, undo), 201);
  });
});
