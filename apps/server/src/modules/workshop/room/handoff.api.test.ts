import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 넘겨주기 (H, docs/작업장.md 18장): 관리자가 작업의 버전 하나를 같은 프로젝트의 다른 작업에 넘긴다.
// 다른 프로젝트 · 보관한 작업 · 같은 작업은 422, 그 작업의 버전이 아니면 404, 같은 버전 · 같은 작업은 처음 것

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function project(): Promise<Json> {
  const body = {
    requestId: randomUUID(),
    kind: 'plain',
    name: '넘김',
    slug: `hand-${randomUUID().slice(0, 6)}`,
  };
  return ok(await api.request('POST', '/api/projects', owner, body), 201);
}

async function room(projectId: string | null, more: Json = {}): Promise<Json> {
  const body = { requestId: randomUUID(), kind: 'design', name: '작업', projectId, ...more };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

/** 작업에 글 하나 → 그 첫 버전 id */
async function version(roomId: string, body = '조사한 것'): Promise<string> {
  const item = ok(
    await api.request('POST', `/api/rooms/${roomId}/posts`, owner, {
      requestId: randomUUID(),
      title: '조사',
      body,
    }),
    201,
  );
  return String(item.versions[0].id);
}

const hand = (from: string, body: Json, who: TestUser = owner) =>
  api.request('POST', `/api/rooms/${from}/handoffs`, who, { requestId: randomUUID(), ...body });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('넘겨주기', () => {
  test('넘기기 · 받은 것 · 넘긴 것, 같은 버전은 한 번', async () => {
    const p = await project();
    const browse = await room(p.id, { name: '조사' });
    const design = await room(p.id, { name: '시안' });
    const v = await version(browse.id);

    assert.equal(
      (await hand(browse.id, { itemVersionId: v, toRoomId: design.id }, TestUser.visitor)).status,
      403,
    );
    const first = ok(
      await hand(browse.id, { itemVersionId: v, toRoomId: design.id, note: '  이 셋을  봐 ' }),
      201,
    );
    assert.equal(first.note, '이 셋을 봐');
    assert.equal(first.byKind, 'owner');
    const again = ok(await hand(browse.id, { itemVersionId: v, toRoomId: design.id }), 201);
    assert.equal(again.id, first.id);

    const got = ok(await api.get(`/api/rooms/${design.id}/handoffs`, owner));
    assert.equal(got.received.length, 1);
    assert.equal(got.received[0].from.name, '조사');
    assert.equal(got.received[0].item.title, '조사');
    assert.equal(got.received[0].version.id, v);
    assert.deepEqual(got.sent, []);
    const sent = ok(await api.get(`/api/rooms/${browse.id}/handoffs`, owner));
    assert.equal(sent.sent[0].to.id, design.id);
    assert.equal((await api.get(`/api/rooms/${design.id}/handoffs`, TestUser.visitor)).status, 403);
  });

  test('막는 것: 다른 프로젝트 · 같은 작업 · 보관 · 남의 버전 · 없는 작업', async () => {
    const p = await project();
    const a = await room(p.id);
    const b = await room(p.id);
    const other = await room((await project()).id);
    const loose = await room(null);
    const v = await version(a.id);
    const reason = async (res: Promise<ApiResult>, status: number) => {
      const r = await res;
      assert.equal(r.status, status, r.text);
      return r.json().reason;
    };
    assert.equal(
      await reason(hand(a.id, { itemVersionId: v, toRoomId: other.id }), 422),
      'handoff_project',
    );
    assert.equal(
      await reason(hand(a.id, { itemVersionId: v, toRoomId: loose.id }), 422),
      'handoff_project',
    );
    assert.equal(
      await reason(hand(a.id, { itemVersionId: v, toRoomId: a.id }), 422),
      'handoff_self',
    );
    // 그 작업의 버전이 아니면 · 없는 작업이면 404
    await reason(hand(b.id, { itemVersionId: v, toRoomId: a.id }), 404);
    await reason(hand(a.id, { itemVersionId: v, toRoomId: randomUUID() }), 404);
    // 보관한 작업은 받지 않는다
    const now = ok(await api.get(`/api/rooms/${b.id}`, owner));
    ok(
      await api.request('PATCH', `/api/rooms/${b.id}`, owner, {
        version: now.room.version,
        archived: true,
      }),
    );
    assert.equal(
      await reason(hand(a.id, { itemVersionId: v, toRoomId: b.id }), 422),
      'handoff_archived',
    );
  });

  test('작업을 열면서 넘기기: 실패하면 작업도 열리지 않는다', async () => {
    const p = await project();
    const a = await room(p.id);
    const v = await version(a.id);
    const opened = await room(p.id, { name: '다음', fromVersionId: v, handoffNote: '이어서' });
    const got = ok(await api.get(`/api/rooms/${opened.id}/handoffs`, owner));
    assert.equal(got.received[0].version.id, v);
    assert.equal(got.received[0].note, '이어서');

    const name = `안 열림 ${randomUUID().slice(0, 6)}`;
    const bad = await api.request('POST', '/api/rooms', owner, {
      requestId: randomUUID(),
      kind: 'design',
      name,
      projectId: (await project()).id,
      fromVersionId: v,
    });
    assert.equal(bad.status, 422, bad.text);
    assert.equal(bad.json().reason, 'handoff_project');
    const list = ok(await api.get('/api/rooms', owner));
    assert.ok(!(list.items as Json[]).some((r) => r.name === name));
  });
});

// 프로젝트 판 (콘솔 K1, docs/작업장.md 19장, GET api/rooms/board): 넘김을 함께 세므로 이 파일의 도움 함수를 쓴다
describe('프로젝트 판', () => {
  test('종류마다 레인 · 마지막 버전 · 받은 넘김, 레인 사이의 넘김 수. 보관한 작업은 빼고 다른 프로젝트는 빈 판', async () => {
    const p = await project();
    const browse = await room(p.id, { kind: 'browser', name: '조사' });
    const design = await room(p.id, { name: '시안' });
    const gone = await room(p.id, { name: '보관' });
    ok(
      await api.request('PATCH', `/api/rooms/${gone.id}`, owner, {
        version: gone.version,
        archived: true,
      }),
    );
    const v = await version(design.id);
    ok(await hand(design.id, { itemVersionId: v, toRoomId: browse.id }), 201);

    const board = (id: string, who: TestUser = owner) =>
      api.get(`/api/rooms/board?projectId=${id}`, who);
    assert.equal((await board(p.id, TestUser.visitor)).status, 403);
    assert.equal((await board('글자')).status, 400);

    const b = ok(await board(p.id));
    assert.deepEqual(
      b.lanes.map((l: Json) => [l.kind, l.rooms.map((r: Json) => r.name)]),
      [
        ['browser', ['조사']],
        ['design', ['시안']],
        ['code', []],
        ['video', []],
      ],
    );
    const [draft] = b.lanes[1].rooms;
    assert.deepEqual([draft.last?.n, draft.last?.itemKind, draft.handoffsIn], [1, 'post', 0]);
    assert.equal(b.lanes[0].rooms[0].last, null);
    assert.equal(b.lanes[0].rooms[0].handoffsIn, 1);
    assert.deepEqual(
      b.flow.map((f: Json) => [f.fromKind, f.toKind, f.count]),
      [['design', 'browser', 1]],
    );
    // 결과물 한 줄 (G1): 보관한 작업은 빼고 결과물마다 마지막 버전
    assert.deepEqual(
      b.outputs.map((o: Json) => [o.roomName, o.roomKind, o.itemKind, o.n, o.image, o.link]),
      [['시안', 'design', 'post', 1, false, null]],
    );
    assert.equal(b.outputs[0].versionId, v);

    const empty = ok(await board(randomUUID()));
    assert.deepEqual(
      empty.lanes.map((l: Json) => l.rooms.length),
      [0, 0, 0, 0],
    );
    assert.deepEqual(empty.flow, []);
    assert.deepEqual(empty.outputs, []);
  });
});
