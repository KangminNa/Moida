import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 결과물 · 판 · 댓글 (docs/작업장.md 12.2 · 12.4 · 12.5): 관리자가 쓰고, 방문자는 403.
//   판은 추가만: 같은 판 위의 두 쓰기 중 하나는 409. 파일은 nosniff · sandbox CSP, HTML 시안은 view=1일 때만 격리해서 연다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
const mark = randomUUID().slice(0, 6);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('그림 내용'),
]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function room(kind = 'design'): Promise<Json> {
  const body = { requestId: randomUUID(), kind, name: `결과물 ${mark}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

/** 파일 하나 올리기 (본문 그대로) */
async function upload(
  roomId: string,
  who: TestUser,
  name: string,
  body: Buffer,
  itemId?: string,
): Promise<{ status: number; json: Json }> {
  const query = new URLSearchParams({ name, ...(itemId ? { itemId } : {}) });
  const res = await fetch(`${api.baseUrl}/api/rooms/${roomId}/files?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', cookie: who.header },
    body,
  });
  return { status: res.status, json: (await res.json()) as Json };
}

const post = (roomId: string, who: TestUser, title = '첫 글') =>
  api.request('POST', `/api/rooms/${roomId}/posts`, who, {
    requestId: randomUUID(),
    title,
    body: '본문',
  });

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});
after(() => api.close());

describe('결과물 · 판', () => {
  test('글: 주인이 쓰고 새 판을 쌓는다. 같은 판 위의 두 번째 쓰기는 409, 판에는 본문이 없다', async () => {
    const r = await room();
    assert.equal((await api.get(`/api/rooms/${r.id}/board`)).status, 403);
    assert.equal((await post(r.id, TestUser.visitor)).status, 403);
    const item = ok(await post(r.id, owner), 201);
    assert.equal(item.kind, 'post');
    assert.equal(item.byKind, 'owner');
    assert.equal(item.versions[0].body, '본문');
    const next = ok(
      await api.request('POST', `/api/room-items/${item.id}/versions`, owner, {
        version: item.version,
        body: '고친 본문',
        note: '두 번째',
      }),
      201,
    );
    assert.deepEqual(
      next.versions.map((v: Json) => v.n),
      [2, 1],
    );
    const stale = await api.request('POST', `/api/room-items/${item.id}/versions`, owner, {
      version: item.version,
      body: '늦은 본문',
    });
    assert.equal(stale.status, 409);
    const board = ok(await api.get(`/api/rooms/${r.id}/board`, owner));
    assert.equal(board.items.length, 1);
    assert.equal(board.items[0].versions[0].body, null);
    // 브라우저 작업도 글(조사 글)을 받는다 (K2b, 19.4). 코드 작업만 422
    const browser = await room('browser');
    assert.equal((await post(browser.id, owner)).status, 201);
  });

  test('파일: 받는 형식만, 그림은 바로 보고 HTML 시안은 디자인 작업에서 view=1일 때만 격리', async () => {
    const r = await room();
    const png = await upload(r.id, owner, '그림.png', PNG);
    assert.equal(png.status, 201, JSON.stringify(png.json));
    assert.equal(png.json.kind, 'file');
    assert.equal(png.json.versions[0].mime, 'image/png');
    const file = await fetch(`${api.baseUrl}/api/room-versions/${png.json.versions[0].id}/file`, {
      headers: { cookie: owner.header },
    });
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(file.headers.get('content-security-policy')), /^sandbox;/);
    assert.match(String(file.headers.get('content-disposition')), /^inline/);
    const exe = await upload(r.id, owner, 'run.exe', Buffer.from('MZ...'));
    assert.equal(exe.status, 422);
    assert.equal(exe.json.reason, 'file_type');
    const b = await room('browser');
    assert.equal((await upload(b.id, owner, 'a.html', Buffer.from('<p>x</p>'))).status, 422);
    const second = await upload(r.id, owner, '그림2.png', PNG, png.json.id);
    assert.deepEqual(
      second.json.versions.map((v: Json) => v.n),
      [2, 1],
    );
    const text = ok(await post(r.id, owner), 201);
    const onPost = await upload(r.id, owner, '그림3.png', PNG, text.id);
    assert.equal(onPost.json.reason, 'item_kind');

    const d = await room('design');
    const draft = await upload(d.id, owner, '시안.html', Buffer.from('<script>1</script>'));
    assert.equal(draft.json.kind, 'draft');
    const url = `${api.baseUrl}/api/room-versions/${draft.json.versions[0].id}/file`;
    const plain = await fetch(url, { headers: { cookie: owner.header } });
    assert.equal(plain.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.match(String(plain.headers.get('content-disposition')), /^attachment/);
    const view = await fetch(`${url}?view=1`, { headers: { cookie: owner.header } });
    assert.equal(view.headers.get('content-type'), 'text/html; charset=utf-8');
    assert.match(String(view.headers.get('content-security-policy')), /allow-scripts/);
    assert.doesNotMatch(String(view.headers.get('content-security-policy')), /allow-same-origin/);
  });

  test('영상 작업: mp4는 결과물 종류 video로 바로 재생, 영상 결과물에는 영상만 쌓고 다른 작업은 영상을 받지 않는다', async () => {
    const mp4 = Buffer.concat([
      Buffer.from('\x00\x00\x00\x18ftypmp42\x00\x00', 'latin1'),
      Buffer.alloc(64),
    ]);
    const v = await room('video');
    assert.equal(v.kind, 'video');
    const clip = await upload(v.id, owner, '소개.mp4', mp4);
    assert.equal(clip.status, 201, JSON.stringify(clip.json));
    assert.equal(clip.json.kind, 'video');
    const url = `${api.baseUrl}/api/room-versions/${clip.json.versions[0].id}/file`;
    const played = await fetch(url, { headers: { cookie: owner.header } });
    assert.equal(played.headers.get('content-type'), 'video/mp4');
    assert.match(String(played.headers.get('content-disposition')), /^inline/);
    const png = await upload(v.id, owner, '그림.png', PNG, clip.json.id);
    assert.equal(png.status, 422);
    assert.equal(png.json.reason, 'item_kind');
    const other = await room('design');
    const refused = await upload(other.id, owner, '소개.mp4', mp4);
    assert.equal(refused.status, 422);
    assert.equal(refused.json.reason, 'file_type');
  });

  test('내 결과물 가져오기: 주인만, 같은 파일을 가리킨다', async () => {
    const r = await room();
    const res = await fetch(
      `${api.baseUrl}/api/outputs/files?name=${encodeURIComponent('보고서.png')}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
        body: PNG,
      },
    );
    const output = (await res.json()) as Json;
    const body = { requestId: randomUUID(), outputId: output.id };
    const item = ok(await api.request('POST', `/api/rooms/${r.id}/outputs`, owner, body), 201);
    assert.equal(item.versions[0].outputId, output.id);
    const again = ok(await api.request('POST', `/api/rooms/${r.id}/outputs`, owner, body), 201);
    assert.equal(again.id, item.id);
    const denied = await api.request('POST', `/api/rooms/${r.id}/outputs`, TestUser.visitor, {
      requestId: randomUUID(),
      outputId: output.id,
    });
    assert.equal(denied.status, 403);
  });

  test('링크(C): 코드 작업에만, https만, 같은 결과물에 새 판', async () => {
    const project = ok(
      await api.request('POST', '/api/projects', owner, {
        requestId: randomUUID(),
        kind: 'repo',
        name: `링크 ${mark}`,
        slug: `link-${randomUUID().slice(0, 6)}`,
        repoId: randomUUID(),
      }),
      201,
    );
    const code = ok(
      await api.request('POST', '/api/rooms', owner, {
        requestId: randomUUID(),
        kind: 'code',
        name: `코드 ${mark}`,
        projectId: project.id,
      }),
      201,
    );
    const link = (extra: Json) =>
      api.request('POST', `/api/rooms/${code.id}/links`, owner, {
        requestId: randomUUID(),
        kind: 'pull_request',
        url: 'https://example.com/pull/1',
        state: 'open',
        ...extra,
      });
    assert.equal(
      (await link({ title: 'PR', url: 'http://example.com/pull/1' })).json().reason,
      'item_link',
    );
    assert.equal((await link({ title: 'PR', kind: 'video' })).json().reason, 'item_link');
    const made = ok(await link({ title: '로그인 PR' }), 201);
    assert.equal(made.kind, 'link');
    assert.deepEqual(made.versions[0].link, {
      kind: 'pull_request',
      url: 'https://example.com/pull/1',
      state: 'open',
    });
    const merged = ok(await link({ itemId: made.id, state: 'merged', note: '머지' }), 201);
    assert.equal(merged.id, made.id);
    assert.deepEqual(
      merged.versions.map((v: Json) => v.link.state),
      ['merged', 'open'],
    );
    // 디자인 작업에는 링크를 두지 않는다
    const design = await room();
    const wrong = await api.request('POST', `/api/rooms/${design.id}/links`, owner, {
      requestId: randomUUID(),
      title: 'PR',
      kind: 'pull_request',
      url: 'https://example.com/pull/2',
    });
    assert.equal(wrong.status, 422, wrong.text);
    assert.equal(wrong.json().reason, 'room_kind');
  });
});

describe('댓글 · 보관', () => {
  test('관리자가 판에 댓글을 달고 끝낸다. 방문자 403', async () => {
    const r = await room();
    const item = ok(await post(r.id, owner), 201);
    assert.equal((await api.get(`/api/rooms/${r.id}/board`, TestUser.visitor)).status, 403);
    assert.equal((await api.get(`/api/room-items/${item.id}`, TestUser.visitor)).status, 403);
    const note = { body: '여기 고쳐 주세요', itemVersionId: item.versions[0].id, anchor: { p: 1 } };
    assert.equal(
      (await api.request('POST', `/api/rooms/${r.id}/comments`, TestUser.visitor, note)).status,
      403,
    );
    const mine = ok(await api.request('POST', `/api/rooms/${r.id}/comments`, owner, note), 201);
    assert.equal(mine.byKind, 'owner');
    assert.deepEqual(mine.anchor, { p: 1 });
    const resolved = ok(
      await api.request('PATCH', `/api/room-comments/${mine.id}`, owner, {
        version: mine.version,
        resolved: true,
      }),
    );
    assert.equal(resolved.resolved, true);
    const board = ok(await api.get(`/api/rooms/${r.id}/board`, owner));
    assert.equal(board.items.length, 1);
    assert.equal(board.comments.length, 1);
  });

  test('보관한 작업에는 쓰지 않는다 (422 room_archived)', async () => {
    const r = await room();
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: r.version,
        archived: true,
      }),
    );
    assert.equal((await post(r.id, owner)).json().reason, 'room_archived');
    assert.equal((await api.get(`/api/rooms/${r.id}/board`, owner)).status, 200);
  });
});
