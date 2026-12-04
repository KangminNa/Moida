import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { CommunitySite } from '../../../testing/community-site';

// 앱 표의 그림 (S5 남은 일, 칸 종류 file): 관리자가 올린 그림을 공개하는 표의 file 칸에 넣고, 방문자는 공개한 줄의 그림만 받는다.
// 보는 사람별: 방문자(기본 도메인 · 앱 도메인) · 회원 · 관리자

type Json = Record<string, unknown>;

// 1×1 PNG (형식은 앞부분으로 본다)
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
const mark = randomUUID().slice(0, 8);

const TABLES = {
  posts: {
    columns: { title: 'text', cover: 'file' },
    read: 'anyone',
    write: 'admin',
    publish: true,
  },
  notes: { columns: { cover: 'file' }, read: 'admin', write: 'admin' },
};

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const admin = (path: string, appId = site.appId) => `/api/community/admin/${appId}${path}`;

/** 관리자의 그림 올리기 (본문은 파일 그대로) */
const upload = (body: Buffer, type: string, as: TestUser = owner, appId = site.appId) =>
  fetch(`${api.baseUrl}${admin('/files', appId)}`, {
    method: 'POST',
    headers: { 'content-type': type, ...(as.header ? { cookie: as.header } : {}) },
    body,
  });

const fileOf = (id: string, column = 'cover', table = 'posts') =>
  fetch(`${api.baseUrl}/api/community/file/${site.appId}/${table}/${id}/${column}`);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await CommunitySite.openPage(api, owner, `file-${mark}`, {
    members: true,
    tables: TABLES,
  });
});
after(() => api.close());

describe('올리기', () => {
  test('관리자만, 그림만(앞부분으로 본다). 같은 내용은 같은 값이다', async () => {
    const first = await upload(PNG, 'image/png');
    assert.equal(first.status, 201);
    const file = (await first.json()) as Json;
    assert.match(String(file.hash), /^[0-9a-f]{64}$/);
    assert.deepEqual([file.mime, file.size], ['image/png', PNG.length]);
    assert.deepEqual(await (await upload(PNG, 'image/png')).json(), file, '같은 내용');

    assert.equal((await upload(PNG, 'image/png', TestUser.visitor)).status, 403);
    // 머리글은 그림이라 해도 내용이 그림이 아니면 받지 않는다
    assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 415);
    assert.equal((await upload(PNG, 'image/png', owner, randomUUID())).status, 404);
  });

  test('회원 올리기는 회원이 넣을 수 있는 표에 file 칸이 있을 때만 (이 앱에는 없다: 404)', async () => {
    const ann = await site.member('ann_files', '앤파일');
    const csrf = String((await site.at('/api/community/me', { as: ann })).json().csrf);
    const res = await site.at('/api/community/files', {
      method: 'POST',
      as: ann,
      body: {},
      headers: { 'x-moida-csrf': csrf },
    });
    // JSON 본문은 파일이 아니다 (형식 검사가 먼저)
    assert.ok([404, 415].includes(res.status), res.text);
    assert.equal((await site.at('/api/community/files', { method: 'POST', body: {} })).status, 401);
  });
});

describe('칸에 넣기와 보기', () => {
  test('올린 그림의 { hash }만 칸에 들어가고 형식 · 크기는 서버가 채운다. 이 앱이 받지 않은 해시는 422', async () => {
    const { hash } = (await (await upload(PNG, 'image/png')).json()) as Json;
    ok(
      await api.request('POST', admin('/data/posts'), owner, {
        rows: [{ title: '사진 글', cover: { hash, mime: 'text/html', size: 1 } }],
      }),
      201,
    );
    const rows = ok(await api.get(admin('/data/posts'), owner)).rows as Json[];
    assert.deepEqual(rows[0]?.cover, { hash, mime: 'image/png', size: PNG.length });

    const stranger = await api.request('POST', admin('/data/posts'), owner, {
      rows: [{ title: '남의 파일', cover: { hash: 'b'.repeat(64) } }],
    });
    assert.equal(stranger.status, 422);
    assert.match(stranger.text, /이 앱에 올리지 않은 파일이에요/);
    const shape = await api.request('POST', admin('/data/posts'), owner, {
      rows: [{ title: '모양', cover: 'https://example.com/a.png' }],
    });
    assert.equal(shape.status, 422);
    // file 칸은 조건 · 정렬에 쓰지 못한다
    assert.equal((await api.get(admin('/data/posts?cover=eq.x'), owner)).status, 400);
  });

  test('방문자는 공개한 줄의 그림만 받는다: nosniff · sandbox, 내리면 다시 없다', async () => {
    const { hash } = (await (await upload(PNG, 'image/png')).json()) as Json;
    ok(
      await api.request('POST', admin('/data/posts'), owner, {
        rows: [{ title: '공개할 글', cover: { hash } }],
      }),
      201,
    );
    const rows = ok(await api.get(admin('/data/posts?title=eq.공개할 글'), owner)).rows as Json[];
    const id = String(rows[0]?.id);
    assert.equal((await fileOf(id)).status, 404, '임시 줄의 그림은 없다');

    const status = (value: string) =>
      api.request('PATCH', admin(`/data/posts/${id}/status`), owner, { status: value });
    assert.equal((await status('published')).status, 204);
    const shown = await fileOf(id);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'image/png');
    assert.equal(shown.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(shown.headers.get('content-security-policy')), /sandbox/);
    assert.deepEqual(Buffer.from(await shown.arrayBuffer()), PNG);
    assert.equal((await fileOf(id, 'title')).status, 404, 'file 칸이 아니다');
    assert.equal((await fileOf(randomUUID())).status, 404);

    assert.equal((await status('draft')).status, 204);
    assert.equal((await fileOf(id)).status, 404, '내린 줄의 그림은 없다');
  });

  test('누구나 읽는 표가 아니면 그림도 없다 (관리자 규칙의 표)', async () => {
    const { hash } = (await (await upload(PNG, 'image/png')).json()) as Json;
    ok(
      await api.request('POST', admin('/data/notes'), owner, { rows: [{ cover: { hash } }] }),
      201,
    );
    const rows = ok(await api.get(admin('/data/notes'), owner)).rows as Json[];
    assert.equal((await fileOf(String(rows[0]?.id), 'cover', 'notes')).status, 404);
  });
});

describe('내보내기', () => {
  test('앱 내보내기 zip에 그림 파일이 함께 든다', async () => {
    const res = await fetch(`${api.baseUrl}${admin('/export')}`, {
      headers: { cookie: owner.header },
    });
    assert.equal(res.status, 200);
    const zip = Buffer.from(await res.arrayBuffer());
    assert.ok(zip.includes(Buffer.from('files/')), 'files/<hash>.png');
  });
});
