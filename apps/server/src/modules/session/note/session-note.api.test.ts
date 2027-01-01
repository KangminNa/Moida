import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 지난 세션의 결론 (docs/세션.md 13장). 보는 사람별:
// 서버 러너만 꺼내고 답한다. 사람: 팀의 결론은 모두 보고, 고치고 끄는 것은 자기 세션이나 관리자
// 기기 · 방문자는 목록 403. 카드와 묶음에는 고를 수 있는 세션의 켜진 결론만 붙는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

// 이름의 숫자가 근거에 없는 숫자(45초)의 근거가 되지 않게 글자로만
const u = randomUUID()
  .slice(0, 8)
  .replace(/\d/g, (d) => 'ghijklmnop'.charAt(Number(d)));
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

async function learn(id: string, answer: Json | string | null): Promise<Json> {
  const { item } = await call(server, 'session_note_take', {});
  assert.equal(item?.id, id, '꺼낸 세션');
  const body =
    answer === null
      ? { error: 'timeout' }
      : { text: typeof answer === 'string' ? answer : JSON.stringify(answer) };
  return { ask: item.ask, ...(await call(server, 'session_note_answer', { id, ...body })) };
}

const list = async (id: string, who = owner): Promise<Json> =>
  ok(await api.get(`/api/sessions/${id}/notes`, who));
const texts = async (id: string) => (await list(id)).notes.map((n: Json) => n.text);
const edit = (who: TestUser, id: string, body: Json) =>
  api.request('PATCH', `/api/session-notes/${id}`, who, { requestId: randomUUID(), ...body });

describe('지난 세션의 결론', () => {
  let talk: Talk;

  before(async () => {
    api = await ApiClient.start();
    owner = await api.signIn();
    await api.useSiteUrl(owner);
    member = (await api.joinMember(owner, `note${u}`)).user;
    server = (await api.browserRunner(owner, `note-server-${u}`)).token;
    push = await api.connectDevice(owner, `note push ${u}`, 'sessions');
    read = await api.connectDevice(owner, `note read ${u}`, 'memory');
    theirs = await api.connectDevice(member, `note theirs ${u}`, 'sessions');
    // 같은 시험 DB의 다른 세션은 보지 않는다
    await sql()`UPDATE session.sessions SET updated_at = now()`;
    talk = new Talk(push);
  });
  after(() => api.close());

  test('조용해진 세션을 꺼내 뽑고, 근거가 맞지 않는 줄은 버린다', async () => {
    const id = await talk.say([
      [`꿀단지${u} 화면을 만들자`, '첫 화면에 둥근 검색창을 두는 안이에요. 진행할까요?'],
      ['진행', '검색창을 만들고 커밋했어요 (a1b2c3d).'],
    ]);
    const got = await learn(id, {
      lines: [
        { kind: '만듦', text: '첫 화면에 검색창을 만들었다 (a1b2c3d)', gone: '', turn: 2 },
        { kind: '만듦', text: '45초마다 다시 읽게 했다', gone: '', turn: 2 },
        { kind: '정함', text: '없는 회차', gone: '', turn: 9 },
      ],
      ends: [],
    });
    assert.match(got.ask, /있던 결론:\n\(없음\)/);
    assert.match(got.ask, /\[2\] \d\d-\d\d 사람: 진행\n답: 검색창을 만들고/);
    assert.deepEqual([got.added, got.refused, got.ended], [1, 2, 0]);
    const { notes, editable } = await list(id);
    assert.equal(editable, true);
    assert.deepEqual(
      notes.map((n: Json) => [n.kind, n.n, n.line, n.on, n.byPerson]),
      [['made', 2, 3, true, false]],
    );
    const [row] = await sql()`SELECT from_n, n FROM session.notes WHERE session_id = ${id}`;
    assert.deepEqual([row?.from_n, row?.n], [1, 2], '승인이라 앞의 제안까지 근거');
    assert.equal(
      (await call(server, 'session_note_take', {})).item,
      null,
      '읽은 세션은 다시 꺼내지 않는다',
    );
  });

  test('이어지면 새 회차만 읽고, 뒤집힌 옛 줄은 끈다', async () => {
    const id = await talk.say([['목록으로 바꿔줘', '왼쪽 목록으로 바꿨어요. 검색창은 없앴어요.']]);
    const got = await learn(id, {
      lines: [{ kind: '지움', text: '첫 화면을 왼쪽 목록으로 바꿨다', gone: '검색창', turn: 3 }],
      ends: ['c1', 'c7'],
    });
    assert.match(got.ask, /c1 \| 만듦 \| 2 \| 첫 화면에 검색창을 만들었다/);
    assert.match(got.ask, /\[2\] \(앞에서 읽음\)/);
    assert.deepEqual([got.added, got.ended], [1, 1]);
    assert.deepEqual(await texts(id), ['첫 화면을 왼쪽 목록으로 바꿨다 (없어진 것: 검색창)']);
  });

  test('카드의 세션 줄 · 회차 목록 · 묶음에 원래 대화와 함께 붙는다', async () => {
    const line = '[지움] 첫 화면을 왼쪽 목록으로 바꿨다 (없어진 것: 검색창)';
    const ask = {
      request: `꿀단지${u} 화면 어떻게 됐지`,
      client_session: `claude_code:${randomUUID()}`,
    };
    const cards = await call(read, 'session_cards', ask);
    assert.ok(cards.text.includes(`\n  결론: ${line}`), cards.text);
    const turns = await call(read, 'session_cards', { ...ask, sessions: [talk.id] });
    assert.ok(turns.text.includes(`결론: ${line} (s1.3)`), turns.text);
    const plan = await call(read, 'session_plan', {
      ...ask,
      chosen: [{ session_id: talk.id, n: 3, role: 'now' }],
    });
    assert.ok(plan.text.startsWith('## 지난 세션의 결론\n'), plan.text);
    assert.ok(plan.text.includes(`- ${line} (회차 3)`));
    assert.match(plan.text, /검색창은 없앴어요/, '원래 대화도');
  });

  test('사람이 고치면 새 줄이 되고, AI는 사람의 줄을 끄지 못한다', async () => {
    const [note] = (await list(talk.id)).notes;
    assert.equal((await edit(member, note.id, { version: note.version, on: false })).status, 403);
    assert.equal((await list(talk.id, member)).editable, false);
    const mine = ok(
      await edit(owner, note.id, { version: note.version, text: '첫 화면은 작업 목록이다' }),
    );
    assert.deepEqual(
      mine.notes.map((n: Json) => [n.text, n.byPerson, n.on]),
      [['첫 화면은 작업 목록이다', true, true]],
    );
    assert.equal((await edit(owner, note.id, { version: note.version + 1, on: true })).status, 409);

    await talk.say([['색을 바꿔줘', '회색으로 바꿨어요.']]);
    assert.equal((await learn(talk.id, { lines: [], ends: ['c1'] })).ended, 0);
    assert.deepEqual(await texts(talk.id), ['첫 화면은 작업 목록이다']);

    const [now] = mine.notes;
    const off = ok(await edit(owner, now.id, { version: now.version, on: false }));
    assert.equal(off.notes[0].on, false, '끈 줄은 다시 켤 수 있게 보인다');
    const cards = await call(read, 'session_cards', {
      request: `꿀단지${u}`,
      sessions: [talk.id],
    });
    assert.doesNotMatch(cards.text, /결론:/, '끈 줄은 붙지 않는다');
  });

  test('팀원은 자기 세션의 결론을 고치고, 못 풀면 세 번까지 다시 꺼낸다', async () => {
    const own = new Talk(theirs, 1);
    const id = await own.say([['메뉴를 지워줘', '메뉴를 지웠어요.']]);
    await learn(id, null);
    await learn(id, '모르겠어요');
    await learn(id, null);
    assert.equal((await call(server, 'session_note_take', {})).item, null);
    await own.say([
      ['단추도 지워줘', '단추를 지웠어요. 비밀번호는 password=Hunter2longvalue99 예요.'],
    ]);
    await learn(id, {
      lines: [
        { kind: '지움', text: '단추를 지웠다 password=Hunter2longvalue99', gone: '단추', turn: 2 },
      ],
    });
    const { notes } = await list(id, member);
    assert.doesNotMatch(JSON.stringify(notes), /Hunter2longvalue99/);
    if (notes[0]) ok(await edit(member, notes[0].id, { version: notes[0].version, on: false }));
  });

  test('하는 중 · 보내지 않기로 한 세션은 읽지 않고, 서버 러너만 꺼낸다', async () => {
    const busy = new Talk(push, 1);
    const id = await busy.say([['표를 만들어줘', '만들었어요.']]);
    await sql()`UPDATE session.sessions SET updated_at = now() WHERE id = ${id}`;
    assert.equal((await call(server, 'session_note_take', {})).item, null, '아직 하는 중');
    await quiet(id);
    await sql()`
      INSERT INTO session.share_marks (id, space_id, session_id, mark, device_id, created_at)
      SELECT gen_random_uuid(), space_id, id, 'withhold', gen_random_uuid(), now() FROM session.sessions WHERE id = ${id}`;
    assert.equal((await call(server, 'session_note_take', {})).item, null, '보내지 않기로 한 것');
    const denied = (
      await api.mcp(read, 'tools/call', { name: 'session_note_take', arguments: {} })
    ).json();
    assert.ok(denied.error || (denied.result as Json).isError);
    assert.equal((await api.get(`/api/sessions/${id}/notes`)).status, 403);
    assert.equal((await api.get(`/api/sessions/${randomUUID()}/notes`, owner)).status, 404);
  });

  test('글과 근거는 고쳐지지 않고 지워지지 않는다', async () => {
    await assert.rejects(sql()`UPDATE session.notes SET note = 'x' WHERE session_id = ${talk.id}`);
    await assert.rejects(sql()`DELETE FROM session.notes WHERE session_id = ${talk.id}`);
  });
});
