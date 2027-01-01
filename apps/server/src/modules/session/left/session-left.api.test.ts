import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 다른 세션에서 끝난 "남음" 끄기 (docs/세션.md 13c장). 보는 사람별:
// 서버 러너만 꺼내고 답한다. 같은 사람의 세션끼리만 견준다. 끈 줄은 사람이 다시 켜고, 다시 켠 줄은 AI가 끄지 못한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const u = randomUUID().slice(0, 8);
let api: ApiClient;
let owner: TestUser;
let member: TestUser;
let server: string;
let push: string;
let read: string;
let theirs: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(token: string, name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json();
  const result = json.result as Json | undefined;
  assert.ok(result && !result.isError, JSON.stringify(json));
  return result.structuredContent ?? {};
}

const sql = () => api.service(Database).sql;
const quiet = (id: string) =>
  sql()`UPDATE session.sessions SET updated_at = now() - interval '1 hour' WHERE id = ${id}`;

/** 사람 말과 답으로 된 세션 파일. 같은 파일에 이어 붙일 수 있다 */
class Talk {
  readonly key = `${randomUUID()}.jsonl`;
  readonly source = randomUUID();
  id = '';
  private bytes = 0;
  private n = 0;

  constructor(
    private readonly token: string,
    private readonly days = 2,
  ) {}

  async say(pairs: [string, string][]): Promise<string> {
    const lines = pairs.flatMap(([ask, answer]) => {
      const i = ++this.n;
      const timestamp = new Date(Date.now() - this.days * 86_400_000 + i * 1000).toISOString();
      const base = { sessionId: this.source, cwd: `/srv/${u}`, timestamp };
      return [
        { ...base, type: 'user', uuid: `u${i}`, message: { role: 'user', content: ask } },
        {
          ...base,
          type: 'assistant',
          uuid: `a${i}`,
          message: { role: 'assistant', content: [{ type: 'text', text: answer }] },
        },
      ];
    });
    const data = Buffer.from(lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    const got = await call(this.token, 'session_push', {
      request_id: randomUUID(),
      tool: 'claude_code',
      file_key: this.key,
      from_byte: this.bytes,
      data: data.toString('base64'),
    });
    this.bytes += data.length;
    this.id = String(got.sessionId);
    await quiet(this.id);
    return this.id;
  }
}

/** 결론 뽑기가 그 세션을 지나가게 한다. lines는 [종류, 글, 회차] */
async function noted(id: string, lines: [string, string, number][] = []): Promise<void> {
  const { item } = await call(server, 'session_note_take', {});
  assert.equal(item?.id, id, '결론을 뽑을 세션');
  const text = JSON.stringify({
    lines: lines.map(([kind, note, turn]) => ({ kind, text: note, gone: '', turn })),
    ends: [],
  });
  const got = await call(server, 'session_note_answer', { id, text });
  assert.equal(got.added, lines.length);
}

const take = async (): Promise<Json | null> => (await call(server, 'session_left_take', {})).item;
const answer = (id: string, items: Json[] | null) =>
  call(
    server,
    'session_left_answer',
    items ? { id, text: JSON.stringify({ items }) } : { id, error: 'timeout' },
  );
const list = async (id: string, who = owner): Promise<Json[]> =>
  ok(await api.get(`/api/sessions/${id}/notes`, who)).notes;
const edit = (note: Json, body: Json) =>
  api.request('PATCH', `/api/session-notes/${note.id}`, owner, {
    requestId: randomUUID(),
    version: note.version,
    ...body,
  });

describe('다른 세션에서 끝난 일 끄기', () => {
  const LEFT = `꿀단지${u} 만료된 토큰 테스트를 아직 쓰지 않음`;
  let first: string;
  let other: string;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    member = (await api.joinMember(owner, `left${u}`)).user;
    server = (await api.browserRunner(owner, `left-server-${u}`)).token;
    push = await api.connectDevice(owner, `left push ${u}`, 'sessions');
    read = await api.connectDevice(owner, `left read ${u}`, 'memory');
    theirs = await api.connectDevice(member, `left theirs ${u}`, 'sessions');
    // 같은 시험 DB의 다른 세션은 보지 않는다
    await sql()`UPDATE session.sessions SET updated_at = now()`;
    first = await new Talk(push, 6).say([
      [`꿀단지${u} 로그인 검토해줘`, '검토했어요. 만료된 토큰 테스트는 아직 쓰지 않았어요.'],
    ]);
    await noted(first, [['남음', LEFT, 1]]);
    other = await new Talk(theirs, 5).say([
      [`꿀단지${u} 로그인`, '만료된 토큰 테스트는 제 것도 남았어요.'],
    ]);
    await noted(other, [['남음', `${LEFT} (팀원)`, 1]]);
  });
  after(() => api.close());

  test('결론을 뽑기 전에는 꺼내지 않고, 뽑은 뒤 같은 사람의 남은 일만 견준다', async () => {
    const id = await new Talk(push, 4).say([
      ['날씨 알려줘', '맑아요.'],
      [`꿀단지${u} 토큰 테스트 이어서`, '만료된 토큰 테스트를 더했고 모두 통과했어요.'],
    ]);
    assert.equal(await take(), null, '아직 결론을 뽑지 않았다');
    await noted(id, [['만듦', '만료된 토큰 테스트를 더했다', 2]]);
    const item = await take();
    assert.equal(item?.id, id);
    assert.ok(item?.ask.includes(`| ${LEFT}\n`), item?.ask);
    assert.doesNotMatch(item?.ask, /팀원|맑아요/);
    assert.match(item?.ask, /나온 곳: 검토했어요/);
    assert.match(item?.ask, /결론: 만듦 · 만료된 토큰 테스트를 더했다/);
    assert.equal(await take(), null, '한 번에 하나만');

    const got = await answer(id, [
      { k: 'k1', is: '끝남', turn: 2, quote: '토큰 테스트를 더했고 모두 통과했어요' },
    ]);
    assert.deepEqual([got.ended, got.refused], [1, 0]);
    const [note] = await list(first);
    assert.equal(note?.on, false);
    assert.deepEqual(
      [note?.ended.how, note?.ended.sessionId, note?.ended.n, note?.ended.line],
      ['done', id, 2, 3],
    );
    assert.match(note?.ended.at, /^\d{4}-/);
    const cards = await call(read, 'session_cards', { request: LEFT, sessions: [first] });
    assert.doesNotMatch(cards.text, /\[남음\]/, '끝난 줄은 다음 대화에 붙지 않는다');
    assert.equal(await take(), null, '견준 세션은 다시 꺼내지 않는다');
    assert.equal((await list(other, member))[0]?.on, true);
  });

  test('사람이 다시 켜면 다시 묻지 않는다', async () => {
    const [off] = await list(first);
    const [on] = ok(await edit(off as Json, { on: true })).notes;
    assert.deepEqual([on.on, on.ended], [true, null]);
    const id = await new Talk(push, 3).say([
      [`꿀단지${u} 토큰 테스트`, '만료된 토큰 테스트를 또 더했어요.'],
    ]);
    await noted(id);
    assert.equal(await take(), null);
    assert.equal((await list(first))[0]?.on, true);
  });

  test('근거가 그 회차에 없으면 끄지 않고, 못 풀면 세 번까지 다시 꺼낸다', async () => {
    const from = new Talk(push, 2);
    const left = await from.say([['엑셀 받기 검토', '엑셀 받기 버튼 색은 정하지 않았어요.']]);
    await noted(left, [['남음', '엑셀 받기 버튼 색을 정해야 함', 1]]);
    const id = await new Talk(push, 1).say([
      ['엑셀 받기 봐줘', '엑셀 받기 버튼은 아직 그대로예요.'],
    ]);
    await noted(id);
    for (const fail of [null, null]) {
      assert.equal((await take())?.id, id);
      await answer(id, fail);
    }
    assert.equal((await take())?.id, id);
    const got = await answer(id, [
      { k: 'k1', is: '끝남', turn: 1, quote: '버튼 색을 파랑으로 정했어요' },
      { k: 'k9', is: '없앰', turn: 1, quote: '버튼은 아직 그대로' },
    ]);
    assert.deepEqual([got.ended, got.refused], [0, 2]);
    assert.equal((await list(left))[0]?.on, true);
    assert.equal(await take(), null);
    const again = await api.mcp(server, 'tools/call', {
      name: 'session_left_answer',
      arguments: { id, text: '{"items":[]}' },
    });
    assert.match(again.text, /꺼낸 세션이 아니에요/);
  });

  test('서버 러너만 꺼낸다', async () => {
    for (const token of [push, read]) {
      const denied = (
        await api.mcp(token, 'tools/call', { name: 'session_left_take', arguments: {} })
      ).json();
      assert.ok(denied.error || (denied.result as Json).isError);
    }
  });
});
