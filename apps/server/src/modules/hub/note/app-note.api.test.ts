import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database } from '../../platform';
import { CommandService } from '../command/command.service';

// 앱별 사용법 (V3b 2026-12-22, docs/허브.md 5r장): 앱이 보낸 자취를 세고 큐에 세우고, 서버 러너의 답이 새 판이 되고,
// 사람이 고친 판은 그대로 남고, 자꾸 실패하는 판은 컴퓨터에 보내지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let server: string;
let hubToken: string;
let hub: TestHub;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

const TRAIL = [
  { say: '친구를 찾는다', acts: [{ kind: 'key', key: 'ctrl+f' }, { kind: 'type' }] },
  { say: '대화를 연다', acts: [{ kind: 'click', on: '첫 줄', failed: '그대로' }] },
  { say: '두 번 누른다', acts: [{ kind: 'double', on: '첫 줄' }] },
];

function trail(over: Json = {}): string {
  const scriptId = randomUUID();
  hub.send('app.trail', {
    scriptId,
    app: 'KakaoTalk',
    ok: true,
    stuck: false,
    turns: 6,
    ms: 40_000,
    trail: TRAIL,
    ...over,
  });
  return scriptId;
}

/** 자취가 큐의 표에 들어간 모습 */
async function kept(scriptId: string): Promise<Json> {
  for (let i = 0; i < 100; i++) {
    const [row] = await api.service(Database).sql<Json[]>`
      SELECT * FROM hub.app_note_queue WHERE script_id = ${scriptId}`;
    if (row) return row;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('자취가 들어오지 않았다');
}

async function answer(body: Json): Promise<Json> {
  const taken = await tool(server, 'hub_note_take', {});
  assert.ok(taken.ok, taken.body.text);
  const { item } = taken.body;
  assert.ok(item, '꺼낼 것이 있다');
  const out = await tool(server, 'hub_note_answer', { id: item.id, text: JSON.stringify(body) });
  assert.ok(out.ok, out.body.text);
  return { ...out.body, kind: item.kind, ask: JSON.parse(item.ask) };
}

const only = async (): Promise<Json> => ok(await api.get('/api/app-notes', owner)).notes[0];

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  hubToken = await TestHub.device(api, owner, 'note 노트북');
  hub = await TestHub.ready(api, hubToken, { name: '사용법 노트북', notesVersion: 'none' });
  assert.deepEqual((await hub.next('notes')).data.notes, []);
  server = (await api.browserRunner(owner, 'note-server')).token;
});

after(() => {
  hub.close();
  return api.close();
});

describe('앱별 사용법', () => {
  test('막혔다가 해낸 일이 먼저 나오고, 답이 사용법이 되어 컴퓨터로 내려간다', async () => {
    const plain = await kept(trail());
    assert.equal(plain.kind, 'new');
    assert.deepEqual([plain.os, plain.app, plain.site], ['macos', 'kakaotalk', '']);
    const twice = trail({ stuck: true });
    assert.equal((await kept(twice)).kind, 'recovered');
    trail({ scriptId: twice });
    const [count] = await api.service(Database).sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.app_note_queue WHERE script_id = ${twice}`;
    assert.equal(count?.n, 1, '같은 일은 한 줄');

    const device = await tool(hubToken, 'hub_note_take', {});
    assert.equal(device.ok, false, '서버 러너만');
    const out = await answer({
      action: 'save',
      lines: ['- 친구는 Ctrl+F로 찾는다.', '목록의 줄은 두 번 눌러야 열린다.'],
      note: '여는 법',
    });
    assert.deepEqual([out.state, out.kind, out.revision], ['done', 'recovered', 1]);
    assert.deepEqual(out.ask.place, { app: 'kakaotalk', os: 'macos' });
    assert.equal(out.ask.trail[0].acts[0].key, 'ctrl+f');
    const sent = await hub.next('notes');
    assert.deepEqual(sent.data.notes, [
      {
        app: 'kakaotalk',
        site: '',
        revision: 1,
        lines: ['친구는 Ctrl+F로 찾는다.', '목록의 줄은 두 번 눌러야 열린다.'],
      },
    ]);
    const skipped = await answer({ action: 'skip', note: '' });
    assert.deepEqual([skipped.kind, skipped.state], ['new', 'skipped']);
    assert.equal(skipped.ask.note.length, 2, '지금 사용법을 함께 준다');
    assert.equal((await kept(trail({ turns: 2 }))).kind, 'used', '짧은 일은 배우지 않는다');
    assert.equal((await tool(server, 'hub_note_take', {})).body.item, null);
  });

  test('사용법을 보고 한 일과 없이 한 일을 나눠 센다', async () => {
    assert.equal((await kept(trail({ noteRevision: 1, turns: 2, ms: 10_000 }))).kind, 'used');
    const note = await only();
    assert.deepEqual(note.withNote, { runs: 1, turns: 2, ms: 10_000 });
    assert.deepEqual(note.withoutNote, { runs: 3, turns: 4.7, ms: 40_000 });
  });

  test('세 번 실패하면 보내지 않고 다시 정리하며, 새 판이 나오면 다시 보낸다', async () => {
    const fail = { ok: false, noteRevision: 1 };
    assert.equal((await kept(trail(fail))).kind, 'failed');
    assert.equal((await kept(trail(fail))).kind, 'failed');
    assert.equal((await kept(trail(fail))).kind, 'broken');
    assert.deepEqual((await hub.next('notes')).data.notes, []);
    assert.deepEqual([(await only()).shaky, (await only()).live], [true, false]);
    const out = await answer({ action: 'save', lines: ['친구 탭에서 찾는다'], note: '바뀜' });
    assert.deepEqual([out.kind, out.revision], ['broken', 2]);
    assert.equal((await hub.next('notes')).data.notes[0].revision, 2);
    assert.equal((await only()).live, true);
  });

  test('사람이 고친 판은 그대로 두고 새 판은 쌓기만 하며, 낡은 판을 고치면 409', async () => {
    const { id } = await only();
    const put = (body: Json) => api.request('PUT', `/api/app-notes/${id}`, owner, body);
    assert.equal((await put({ lines: ['x'], revision: 1 })).status, 409);
    assert.equal((await put({ lines: [' '], revision: 2 })).status, 422);
    const mine = ok(await put({ lines: ['내가 적은 줄'], revision: 2 }));
    assert.deepEqual([mine.revision, mine.pinned, mine.by], [3, true, 'human']);
    assert.deepEqual((await hub.next('notes')).data.notes[0].lines, ['내가 적은 줄']);

    await kept(trail({ stuck: true, noteRevision: 3 }));
    assert.equal((await answer({ action: 'save', lines: ['모델의 줄'], note: '' })).revision, 4);
    await hub.next('notes');
    const after = await only();
    assert.deepEqual([after.revision, after.newer, after.lines], [3, 1, ['내가 적은 줄']]);
    for (let i = 0; i < 3; i++) await kept(trail({ ok: false, noteRevision: 3 }));
    assert.deepEqual([(await only()).shaky, (await only()).live], [true, true], '멈추지 않는다');

    const state = (body: Json) => api.request('POST', `/api/app-notes/${id}/state`, owner, body);
    assert.equal(ok(await state({ pick: 4 })).lines[0], '모델의 줄');
    assert.equal(ok(await state({ pick: null })).pinned, false);
    assert.equal((await state({ pick: 99 })).status, 404);
    assert.equal(ok(await state({ on: false })).live, false);
    assert.equal((await kept(trail({ stuck: true }))).kind, 'used', '끈 것은 배우지 않는다');
    const revs = ok(await api.get(`/api/app-notes/${id}/revisions`, owner));
    assert.deepEqual(
      revs.revisions.map((r: Json) => r.by),
      ['moda', 'human', 'moda', 'moda'],
    );
    assert.equal((await api.get('/api/app-notes')).status, 403);
  });

  test('사이트는 OS와 상관없이 하나이고, 자리가 틀린 자취는 받지 않는다', async () => {
    const site = await kept(trail({ app: undefined, site: 'mail.example.com', stuck: true }));
    assert.deepEqual([site.os, site.app, site.site], ['', '', 'mail.example.com']);
    trail({ site: 'mail.example.com' });
    await hub.next('error');
    trail({ app: undefined, site: '10.0.0.1' });
    await hub.next('error');
    trail({ typed: '비밀' });
    await hub.next('error');
  });

  test('화면을 보며 한 일은 명령 책의 큐에 서지 않는다', async () => {
    const sql = api.service(Database).sql;
    const { hubs } = ok(await api.get('/api/hubs', owner));
    const { id: hubId } = hubs[0];
    const [space] = await sql<Json[]>`SELECT space_id FROM hub.hubs WHERE id = ${hubId}`;
    const ended = async (verb: string) => {
      const scriptId = randomUUID();
      const script = { steps: [{ kind: 'exact', hand: 'desktop', verb, args: {} }] };
      await sql`
        INSERT INTO hub.scripts (id, space_id, hub_id, request_id, goal, script)
        VALUES (${scriptId}, ${space?.space_id}, ${hubId}, ${scriptId}, '보내기', ${sql.json(script)})`;
      const end = { scriptId, hubId, status: 'done', taskId: null, command: null, revision: null };
      await api.service(CommandService).noteEnd(space?.space_id, end);
      return (await sql`SELECT 1 FROM hub.command_feedback WHERE script_id = ${scriptId}`).length;
    };
    assert.deepEqual([await ended('do'), await ended('click')], [0, 1]);
  });
});
