import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { SearchSite } from '../../../testing/search-site';

// 결과물 · 판 · 댓글 (docs/작업장.md 12.2 · 12.4 · 12.5): 주인과 회원이 같은 길을 쓰고 권한은 참여로 정한다.
//   방문자 401 · 참여하지 않은 회원 404 · view는 읽기만 · comment는 댓글까지 · edit는 결과물 · 판까지
//   판은 추가만: 같은 판 위의 두 쓰기 중 하나는 409. 파일은 nosniff · sandbox CSP, HTML 시안은 view=1일 때만 격리해서 연다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let site: SearchSite;
const mark = randomUUID().slice(0, 6);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('그림 내용'),
]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const tokenOf = (link: string): string => String(new URL(link, 'http://x').searchParams.get('t'));

async function room(kind = 'design'): Promise<Json> {
  const body = { requestId: randomUUID(), kind, name: `결과물 ${mark}` };
  return ok(await api.request('POST', '/api/rooms', owner, body), 201);
}

/** 그 작업에 role로 참여한 회원 */
async function member(roomId: string, role: string): Promise<TestUser> {
  const name = `${role}${randomUUID().slice(0, 6)}`;
  const sent = ok(
    await api.request('POST', '/api/grants', owner, {
      requestId: randomUUID(),
      roomId,
      email: SearchSite.emailOf(name),
      role,
    }),
    201,
  );
  const user = await site.reader(name);
  ok(await api.request('POST', '/api/w/invites/accept', user, { token: tokenOf(sent.link) }));
  return user;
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
  site = await SearchSite.open(api, owner);
});
after(() => api.close());

describe('결과물 · 판', () => {
  test('글: 주인이 쓰고 새 판을 쌓는다. 같은 판 위의 두 번째 쓰기는 409, 판에는 본문이 없다', async () => {
    const r = await room();
    assert.equal((await api.get(`/api/rooms/${r.id}/board`)).status, 401);
    assert.equal((await post(r.id, TestUser.visitor)).status, 401);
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
    // 글은 디자인 · 글 작업에만 (C): 브라우저 작업에는 422
    const browser = await room('browser');
    assert.equal((await post(browser.id, owner)).json().reason, 'room_kind');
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
    const editor = await member(r.id, 'edit');
    const denied = await api.request('POST', `/api/rooms/${r.id}/outputs`, editor, {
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

describe('회원의 권한', () => {
  test('view는 읽기만, comment는 댓글까지, edit는 결과물까지. 참여하지 않으면 404', async () => {
    const r = await room();
    const item = ok(await post(r.id, owner), 201);
    const viewer = await member(r.id, 'view');
    const commenter = await member(r.id, 'comment');
    const editor = await member(r.id, 'edit');
    const stranger = await site.reader(`None${randomUUID().slice(0, 6)}`);

    assert.equal((await api.get(`/api/rooms/${r.id}/board`, stranger)).status, 404);
    assert.equal((await api.get(`/api/room-items/${item.id}`, stranger)).status, 404);
    assert.equal(ok(await api.get(`/api/room-items/${item.id}`, viewer)).versions[0].body, '본문');
    assert.equal((await post(r.id, viewer)).status, 403);
    const note = { body: '여기 고쳐 주세요', itemVersionId: item.versions[0].id, anchor: { p: 1 } };
    assert.equal(
      (await api.request('POST', `/api/rooms/${r.id}/comments`, viewer, note)).status,
      403,
    );
    assert.equal((await post(r.id, commenter)).status, 403);
    assert.equal((await upload(r.id, commenter, 'a.png', PNG)).status, 403);

    const mine = ok(await api.request('POST', `/api/rooms/${r.id}/comments`, commenter, note), 201);
    assert.equal(mine.byKind, 'member');
    assert.deepEqual(mine.anchor, { p: 1 });
    const fromOwner = ok(
      await api.request('POST', `/api/rooms/${r.id}/comments`, owner, { body: '주인의 말' }),
      201,
    );
    const notMine = await api.request('PATCH', `/api/room-comments/${fromOwner.id}`, commenter, {
      version: fromOwner.version,
      resolved: true,
    });
    assert.equal(notMine.status, 403);
    const resolved = ok(
      await api.request('PATCH', `/api/room-comments/${mine.id}`, commenter, {
        version: mine.version,
        resolved: true,
      }),
    );
    assert.equal(resolved.resolved, true);
    ok(
      await api.request('PATCH', `/api/room-comments/${fromOwner.id}`, editor, {
        version: fromOwner.version,
        resolved: true,
      }),
    );

    const written = ok(await post(r.id, editor, '회원의 글'), 201);
    assert.equal(written.byKind, 'member');
    assert.equal((await upload(r.id, editor, 'b.png', PNG)).status, 201);
    const board = ok(await api.get(`/api/rooms/${r.id}/board`, viewer));
    assert.equal(board.items.length, 3);
    assert.equal(board.comments.length, 2);
  });

  test('보관한 작업에는 쓰지 않는다 (422 room_archived), 회원에게는 없는 작업', async () => {
    const r = await room();
    const editor = await member(r.id, 'edit');
    ok(
      await api.request('PATCH', `/api/rooms/${r.id}`, owner, {
        version: r.version,
        archived: true,
      }),
    );
    assert.equal((await post(r.id, owner)).json().reason, 'room_archived');
    assert.equal((await api.get(`/api/rooms/${r.id}/board`, owner)).status, 200);
    assert.equal((await post(r.id, editor)).status, 404);
  });
});
