import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database } from '../../platform';

// 앱 기능 기록 (V5c 2026-12-24, docs/허브.md 5z-2장): 해낸 일에서 기능 카드가 나와 컴퓨터로 내려가고,
// 사람 이름과 보낸 글은 막히고, 자꾸 실패하면 쉬고, 사람이 고친 카드는 그대로 남는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let server: string;
let hub: TestHub;
let old: TestHub;

const CARD = {
  name: '쪽지 보내기',
  when: '채팅과 달리 제목 없이 한 번 보내고 끝낼 때',
  steps: ['1. 위쪽 봉투 아이콘을 누른다', '새 쪽지를 누르고 받는 사람을 고른다', '보내기를 누른다'],
  done: '보낸 쪽지함에 새 줄이 보인다',
};
const TRAIL = [
  { say: '쪽지함을 연다', acts: [{ kind: 'click', on: '쪽지', where: '오른쪽 위' }] },
  { say: '새 쪽지를 쓴다', acts: [{ kind: 'click', on: '새 쪽지', where: '가운데 위' }] },
];

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(name: string, args: Json): Promise<Json> {
  const json = (await api.mcp(server, 'tools/call', { name, arguments: args })).json() as Json;
  assert.ok(json.result && !json.result.isError, JSON.stringify(json));
  return json.result.structuredContent;
}

/** 앱이 자취를 보내고 큐에 들어간 모습 */
async function trail(over: Json = {}): Promise<Json> {
  const scriptId = randomUUID();
  const base = { scriptId, app: 'Messenger', ok: true, stuck: false, turns: 6, ms: 30_000 };
  hub.send('app.trail', { ...base, trail: TRAIL, ...over });
  for (let i = 0; i < 100; i++) {
    const [row] = await api.service(Database).sql<Json[]>`
      SELECT * FROM hub.app_note_queue WHERE script_id = ${over.scriptId ?? scriptId}`;
    if (row) return row;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('자취가 들어오지 않았다');
}

async function answer(body: Json): Promise<Json> {
  const { item } = await tool('hub_note_take', {});
  assert.ok(item, '꺼낼 것이 있다');
  const out = await tool('hub_note_answer', { id: item.id, text: JSON.stringify(body) });
  return { ...out, kind: item.kind, ask: JSON.parse(item.ask) };
}

const save = (features: Json[], more: Json = {}) =>
  answer({ action: 'save', features, note: '배움', ...more });
const cards = async (): Promise<Json[]> => ok(await api.get('/api/app-features', owner)).features;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  const token = await TestHub.device(api, owner, 'feature 노트북');
  const hello = { name: '기능 노트북', notesVersion: 'none', featuresVersion: 'none' };
  hub = await TestHub.ready(api, token, hello);
  assert.deepEqual((await hub.next('features')).data.features, []);
  const other = await TestHub.device(api, owner, 'feature 옛 앱');
  old = await TestHub.ready(api, other, { name: '옛 앱', notesVersion: 'none' });
  await old.next('notes');
  server = (await api.browserRunner(owner, 'feature-server')).token;
});

after(async () => {
  // 같은 DB를 쓰는 다음 테스트에 남지 않게
  for (const kind of ['app-features', 'app-notes'])
    for (const one of ok(await api.get(`/api/${kind}`, owner))[kind.slice(4)])
      await api.request('POST', `/api/${kind}/${one.id}/state`, owner, { on: false });
  hub.close();
  old.close();
  return api.close();
});

describe('앱 기능 기록', () => {
  test('해낸 일이 카드가 되어 내려가고 옛 앱에는 보내지 않는다', async () => {
    assert.equal((await trail()).kind, 'new');
    const out = await save([CARD], { lines: ['쪽지와 채팅은 따로 있다'] });
    assert.deepEqual([out.state, out.revision, out.features], ['done', 1, ['쪽지 보내기']]);
    assert.equal(out.ask.trail[0].acts[0].where, '오른쪽 위');
    const { data } = await hub.next('features');
    assert.deepEqual(data.features, [
      {
        ...CARD,
        app: 'messenger',
        site: '',
        revision: 1,
        steps: ['위쪽 봉투 아이콘을 누른다', ...CARD.steps.slice(1)],
      },
    ]);
    assert.equal((await old.next('notes')).data.notes.length, 1, '옛 앱은 사용법만');

    await trail();
    const again = await save([{ ...CARD, name: '쪽지  보내기', done: '새 줄' }]);
    assert.deepEqual(again.ask.features[0].name, '쪽지 보내기', '지금 카드를 함께 준다');
    const [card, ...rest] = await cards();
    assert.deepEqual([rest.length, card?.revision, card?.done], [0, 2, '새 줄']);
    await hub.next('features');
  });

  test('사람 이름이나 보낸 글이 섞인 카드는 남기지 않고 나머지는 남긴다', async () => {
    const { sql } = api.service(Database);
    const scriptId = randomUUID();
    const goal = '최유나에게 "내일 만나요"라고 쪽지 답장을 보내줘';
    const [row] = await sql<Json[]>`SELECT space_id, id FROM hub.hubs WHERE name = '기능 노트북'`;
    const script = { steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args: { goal } }] };
    await sql`
      INSERT INTO hub.scripts (id, space_id, hub_id, request_id, goal, script)
      VALUES (${scriptId}, ${row?.space_id}, ${row?.id}, ${scriptId}, '쪽지', ${sql.json(script)})`;
    await trail({ scriptId });
    const out = await save([
      { ...CARD, name: '쪽지 답장', steps: ['최유나의 쪽지를 연다'] },
      { ...CARD, name: '쪽지 찾기' },
    ]);
    assert.equal(out.ask.goal, goal);
    assert.deepEqual([out.state, out.features], ['done', ['쪽지 찾기']]);
    assert.match(out.note, /섞였어요/);
    await hub.next('features');
    await trail();
    const bad = await save([{ ...CARD, done: 'me@example.com에게 간다' }]);
    assert.deepEqual([bad.state, bad.features], ['skipped', []]);
    const find = (await cards()).find((c) => c.name === '쪽지 찾기');
    const revs = ok(await api.get(`/api/app-features/${find?.id}/revisions`, owner)).revisions;
    assert.deepEqual([revs[0].from.goal, revs[0].by], ['쪽지', 'moda']);
  });

  test('카드를 보고도 세 번 실패하면 쉬고, 새 버전이 나오면 다시 보낸다', async () => {
    const seen = { feature: '쪽지 보내기', featureRevision: 2 };
    assert.equal((await trail(seen)).kind, 'used', '카드대로 된 일은 배우지 않는다');
    for (const kind of ['failed', 'failed', 'broken'])
      assert.equal((await trail({ ...seen, ok: false })).kind, kind);
    const left = (await hub.next('features')).data.features.map((f: Json) => f.name);
    assert.deepEqual(left, ['쪽지 찾기']);
    const [card] = (await cards()).filter((c) => c.name === CARD.name);
    assert.deepEqual([card?.shaky, card?.live, card?.uses, card?.fails], [true, false, 4, 3]);
    const out = await save([CARD]);
    assert.deepEqual([out.kind, out.ask.used], ['broken', '쪽지 보내기']);
    assert.equal((await hub.next('features')).data.features.length, 2);
  });

  test('사람이 고친 카드는 그대로 두고, 끈 카드는 보내지도 고치지도 않는다', async () => {
    const [card] = (await cards()).filter((c) => c.name === CARD.name);
    const path = `/api/app-features/${card?.id}`;
    const put = (body: Json) => api.request('PUT', path, owner, body);
    const text = { when: '내 말', steps: ['하나'], done: '끝' };
    assert.equal((await put({ ...text, revision: 1 })).status, 409);
    assert.equal((await put({ ...text, steps: [], revision: 3 })).status, 422);
    const mine = ok(await put({ ...text, revision: 3 }));
    assert.deepEqual([mine.revision, mine.pinned, mine.by], [4, true, 'human']);
    await hub.next('features');
    await trail({ stuck: true });
    await save([CARD]);
    await hub.next('features');
    const [now] = (await cards()).filter((c) => c.name === CARD.name);
    assert.deepEqual([now?.when, now?.newer], ['내 말', 1]);

    const off = ok(await api.request('POST', `${path}/state`, owner, { on: false }));
    assert.equal(off.live, false);
    assert.equal((await hub.next('features')).data.features.length, 1);
    await trail({ stuck: true });
    const out = await save([CARD]);
    assert.deepEqual([out.state, out.ask.off], ['skipped', ['쪽지 보내기']]);
    assert.equal((await api.get('/api/app-features')).status, 403);
    assert.equal((await api.get(`/api/app-features/${randomUUID()}/revisions`, owner)).status, 404);
  });
});
