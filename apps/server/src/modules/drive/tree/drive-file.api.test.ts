import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';

// 파일 D1의 파일 (2026-12-11). 보는 사람별: 방문자 · write 기기는 올리기 · 보기 403, 관리자만.
// 규칙: 같은 폴더의 같은 이름 409 name_taken, 새로 올리면 버전이 쌓이고 지난 버전도 받는다,
// 미리 보기는 앞부분으로 알아본 그림 · PDF · 영상만, 빈 파일 422, 휴지통 폴더로는 옮기지 못한다(404)
// 파일 D2 문서: 빈 문서(판 1) · 버전 저장(메모) · 옛 version 409 · 문서 아닌 파일 422 not_doc · 문서에 올리기 422 not_blob · .md 받기 · 480KB 넘음 413

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('그림'),
]);

let api: ApiClient;
let owner: TestUser;
let writer: Record<string, string>;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

function send(path: string, body: Buffer, headers: Record<string, string>) {
  return fetch(`${api.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body,
  });
}

async function upload(name: string, body: Buffer | string, folderId?: string): Promise<Json> {
  const query = new URLSearchParams({ name, requestId: randomUUID() });
  if (folderId) query.set('folderId', folderId);
  const res = await send(`/api/drive/files?${query}`, Buffer.from(body), {
    cookie: owner.header,
  });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as Json;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'drive-file-writer')}` };
});

after(() => api.close());

describe('파일 D1 파일 (api/drive/files)', () => {
  test('방문자 · write 기기는 403', async () => {
    const query = `?name=x.txt&requestId=${randomUUID()}`;
    assert.equal((await send(`/api/drive/files${query}`, Buffer.from('a'), {})).status, 403);
    assert.equal((await send(`/api/drive/files${query}`, Buffer.from('a'), writer)).status, 403);
    const mine = await upload(`비밀 ${mark}.txt`, '내용');
    assert.equal((await api.get(`/api/drive/files/${mine.id}`, TestUser.visitor)).status, 403);
    const content = await fetch(`${api.baseUrl}/api/drive/files/${mine.id}/content`, {
      headers: writer,
    });
    assert.equal(content.status, 403);
  });

  test('올리기 · 같은 이름 409 · 같은 requestId는 처음 것 · 빈 파일 422', async () => {
    const file = await upload(`메모 ${mark}.txt`, '첫 줄');
    assert.equal(file.mime, 'text/plain');
    assert.equal(file.revision, 1);
    assert.equal(file.canInline, false);
    const root = ok(await api.get('/api/drive', owner));
    assert.ok(root.files.some((f: Json) => f.id === file.id));
    const query = new URLSearchParams({ name: `메모 ${mark}.TXT`, requestId: randomUUID() });
    const taken = await send(`/api/drive/files?${query}`, Buffer.from('다른'), {
      cookie: owner.header,
    });
    assert.equal(taken.status, 409);
    assert.equal(((await taken.json()) as Json).reason, 'name_taken');
    const once = new URLSearchParams({ name: `한 번 ${mark}.txt`, requestId: randomUUID() });
    const a = await send(`/api/drive/files?${once}`, Buffer.from('같다'), { cookie: owner.header });
    const b = await send(`/api/drive/files?${once}`, Buffer.from('같다'), { cookie: owner.header });
    assert.equal(((await a.json()) as Json).id, ((await b.json()) as Json).id);
    const empty = new URLSearchParams({ name: `빈 ${mark}.txt`, requestId: randomUUID() });
    const none = await send(`/api/drive/files?${empty}`, Buffer.alloc(0), {
      cookie: owner.header,
    });
    assert.equal(none.status, 422);
  });

  test('새 버전 · 지난 버전 받기 · 미리 보기는 그림만', async () => {
    const file = await upload(`그림 ${mark}.png`, PNG);
    assert.equal(file.mime, 'image/png');
    assert.equal(file.canInline, true);
    const fake = await upload(`가짜 그림 ${mark}.png`, '<html>');
    assert.equal(fake.canInline, false, '이름만 그림이면 미리 보기 없음');
    const stale = await send(
      `/api/drive/files/${file.id}/revisions?version=${file.version + 5}`,
      Buffer.from('x'),
      { cookie: owner.header },
    );
    assert.equal(stale.status, 409);
    const res = await send(
      `/api/drive/files/${file.id}/revisions?version=${file.version}`,
      Buffer.from('둘째 내용'),
      { cookie: owner.header },
    );
    assert.equal(res.status, 201, await res.clone().text());
    const second = (await res.json()) as Json;
    assert.equal(second.revision, 2);
    assert.equal(second.canInline, false);
    const detail = ok(await api.get(`/api/drive/files/${file.id}`, owner));
    assert.deepEqual(
      detail.revisions.map((r: Json) => r.revision),
      [2, 1],
    );
    const latest = await fetch(`${api.baseUrl}/api/drive/files/${file.id}/content`, {
      headers: { cookie: owner.header },
    });
    assert.equal(await latest.text(), '둘째 내용');
    assert.match(String(latest.headers.get('content-disposition')), /^attachment/);
    assert.equal(latest.headers.get('x-content-type-options'), 'nosniff');
    const old = await fetch(`${api.baseUrl}/api/drive/files/${file.id}/content?rev=1&inline=1`, {
      headers: { cookie: owner.header },
    });
    assert.equal(old.status, 200);
    assert.deepEqual(Buffer.from(await old.arrayBuffer()), PNG);
    assert.match(String(old.headers.get('content-disposition')), /^inline/);
    const notInline = await api.get(`/api/drive/files/${file.id}/content?inline=1`, owner);
    assert.equal(notInline.status, 422);
  });

  test('이름 · 폴더 바꾸기 · 휴지통 · 휴지통 폴더로는 404', async () => {
    const file = await upload(`옮길 ${mark}.txt`, '내용');
    const target = ok(
      await api.request('POST', '/api/drive/folders', owner, {
        requestId: randomUUID(),
        name: `받는 곳 ${mark}`,
      }),
      201,
    );
    const moved = ok(
      await api.request('PATCH', `/api/drive/files/${file.id}`, owner, {
        version: file.version,
        folderId: target.id,
        name: `옮긴 ${mark}.txt`,
      }),
    );
    assert.equal(moved.folderId, target.id);
    assert.equal(moved.revision, 1, '이름은 버전을 쌓지 않는다');
    const inside = ok(await api.get(`/api/drive?folderId=${target.id}`, owner));
    assert.deepEqual(
      inside.files.map((f: Json) => f.id),
      [file.id],
    );
    const trashedFile = ok(
      await api.request('POST', `/api/drive/files/${file.id}/trash`, owner, {
        version: moved.version,
      }),
    );
    assert.ok(trashedFile.deletedAt);
    const trash = ok(await api.get('/api/drive/trash', owner));
    assert.ok(trash.files.some((f: Json) => f.id === file.id));
    const restored = ok(
      await api.request('POST', `/api/drive/files/${file.id}/restore`, owner, {
        version: trashedFile.version,
      }),
    );
    assert.equal(restored.deletedAt, null);
    const other = await upload(`다른 ${mark}.txt`, '다른');
    ok(
      await api.request('POST', `/api/drive/folders/${target.id}/trash`, owner, {
        version: target.version,
      }),
    );
    const blocked = await api.request('PATCH', `/api/drive/files/${other.id}`, owner, {
      version: other.version,
      folderId: target.id,
    });
    assert.equal(blocked.status, 404);
  });
});

describe('파일 D2 문서 (api/drive/docs · doc-revisions)', () => {
  async function newDoc(name: string, requestId = randomUUID()): Promise<ApiResult> {
    return api.request('POST', '/api/drive/docs', owner, { requestId, name });
  }

  test('방문자 · write 기기는 403', async () => {
    const body = { requestId: randomUUID(), name: `문서 ${mark}` };
    assert.equal(
      (await api.request('POST', '/api/drive/docs', TestUser.visitor, body)).status,
      403,
    );
    assert.equal(
      (await api.request('POST', '/api/drive/docs', TestUser.visitor, body, writer)).status,
      403,
    );
    const doc = ok(await newDoc(`남의 눈 ${mark}`), 201);
    assert.equal((await api.get(`/api/drive/files/${doc.id}/doc`, TestUser.visitor)).status, 403);
    const save = await api.request(
      'POST',
      `/api/drive/files/${doc.id}/doc-revisions`,
      TestUser.visitor,
      { version: doc.version, body: 'x' },
      writer,
    );
    assert.equal(save.status, 403);
  });

  test('새 문서는 판 1의 빈 글 · 같은 requestId는 처음 것 · 같은 이름 409', async () => {
    const requestId = randomUUID();
    const doc = ok(await newDoc(`계획 ${mark}`, requestId), 201);
    assert.equal(doc.kind, 'doc');
    assert.equal(doc.revision, 1);
    const again = ok(await newDoc(`계획 ${mark}`, requestId), 201);
    assert.equal(again.id, doc.id);
    const reused = await newDoc(`다른 이름 ${mark}`, requestId);
    assert.equal(reused.status, 409);
    assert.equal(reused.json().reason, 'request_reused');
    const taken = await newDoc(`계획 ${mark}`.toUpperCase());
    assert.equal(taken.status, 409);
    assert.equal(taken.json().reason, 'name_taken');
    const read = ok(await api.get(`/api/drive/files/${doc.id}/doc`, owner));
    assert.equal(read.body, '');
    assert.equal(read.revision, 1);
  });

  test('버전 저장은 판을 쌓고, 지난 판도 .md로 받는다 · 옛 version 409', async () => {
    const doc = ok(await newDoc(`회의록 ${mark}`), 201);
    const saved = ok(
      await api.request('POST', `/api/drive/files/${doc.id}/doc-revisions`, owner, {
        version: doc.version,
        body: '# 회의\n\n첫 안건',
        note: '  첫 정리  ',
      }),
      201,
    );
    assert.equal(saved.revision, 2);
    const stale = await api.request('POST', `/api/drive/files/${doc.id}/doc-revisions`, owner, {
      version: doc.version,
      body: '덮어쓰기',
    });
    assert.equal(stale.status, 409);
    const read = ok(await api.get(`/api/drive/files/${doc.id}/doc`, owner));
    assert.equal(read.body, '# 회의\n\n첫 안건');
    assert.equal(read.revision, 2);
    const detail = ok(await api.get(`/api/drive/files/${doc.id}`, owner));
    const notes = detail.revisions.map((r: Json) => [r.revision, r.note]);
    assert.deepEqual(notes.sort(), [
      [1, null],
      [2, '첫 정리'],
    ]);
    const md = await fetch(`${api.baseUrl}/api/drive/files/${doc.id}/content`, {
      headers: { cookie: owner.header },
    });
    assert.equal(md.status, 200);
    assert.match(md.headers.get('content-type') ?? '', /^text\/markdown/);
    assert.match(md.headers.get('content-disposition') ?? '', /\.md/);
    assert.equal(await md.text(), '# 회의\n\n첫 안건');
    const first = await fetch(`${api.baseUrl}/api/drive/files/${doc.id}/content?rev=1`, {
      headers: { cookie: owner.header },
    });
    assert.equal(await first.text(), '');
  });

  test('문서 아닌 파일 422 not_doc · 문서에 올리기 422 not_blob · 너무 길면 413', async () => {
    const file = await upload(`글자 ${mark}.txt`, '글자');
    const notDoc = await api.request('POST', `/api/drive/files/${file.id}/doc-revisions`, owner, {
      version: file.version,
      body: '글',
    });
    assert.equal(notDoc.status, 422);
    assert.equal(notDoc.json().reason, 'not_doc');
    assert.equal((await api.get(`/api/drive/files/${file.id}/doc`, owner)).status, 422);
    const doc = ok(await newDoc(`긴 글 ${mark}`), 201);
    const blob = await send(
      `/api/drive/files/${doc.id}/revisions?version=${doc.version}`,
      Buffer.from('내용'),
      { cookie: owner.header },
    );
    assert.equal(blob.status, 422);
    assert.equal(((await blob.json()) as Json).reason, 'not_blob');
    const long = await api.request('POST', `/api/drive/files/${doc.id}/doc-revisions`, owner, {
      version: doc.version,
      body: '가'.repeat(165 * 1024),
    });
    assert.equal(long.status, 413);
  });
});
