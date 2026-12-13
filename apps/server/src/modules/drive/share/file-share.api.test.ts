import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 파일 공유 링크 (2026-12-13): 관리자가 파일의 버전 하나를 기간(1 · 7 · 30일)을 정해 로그인 없이 볼 수 있게 연다.
// 링크(/share/f/<토큰>)는 웹이 GET api/drive/shares/open/<토큰>으로 넘긴다. 버전은 만든 때의 것으로 고정한다.
// 끄거나 기간이 지나거나 파일 · 위 폴더가 휴지통에 가면 404. 결과물 링크와 서명 열쇠가 달라 서로 바꿔 쓰지 못한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writer: Record<string, string>;
const mark = randomUUID().slice(0, 8);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

function send(path: string, body: Buffer) {
  return fetch(`${api.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', cookie: owner.header },
    body,
  });
}

async function upload(name: string, body: string, folderId?: string): Promise<Json> {
  const query = new URLSearchParams({ name: `${mark} ${name}`, requestId: randomUUID() });
  if (folderId) query.set('folderId', folderId);
  const res = await send(`/api/drive/files?${query}`, Buffer.from(body));
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as Json;
}

const share = (fileId: unknown, more: Json = {}) =>
  api.request('POST', '/api/drive/shares', owner, {
    requestId: randomUUID(),
    fileId,
    days: 7,
    ...more,
  });
/** 링크로 연다 (로그인 없이) */
const open = (path: string) => api.get(`/api/drive/shares/open/${path.replace('/share/f/', '')}`);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'drive-share-writer')}` };
});

after(() => api.close());

describe('파일 공유 링크 (api/drive/shares)', () => {
  test('방문자 · write 기기는 목록도 만들기도 못 한다 (403)', async () => {
    const file = await upload('막힌.txt', '막힘');
    assert.equal((await api.get('/api/drive/shares', TestUser.visitor)).status, 403);
    const body = { requestId: randomUUID(), fileId: file.id, days: 7 };
    assert.equal(
      (await api.request('POST', '/api/drive/shares', TestUser.visitor, body)).status,
      403,
    );
    assert.equal(
      (await api.request('POST', '/api/drive/shares', TestUser.visitor, body, writer)).status,
      403,
    );
  });

  test('만들면 로그인 없이 글로 열리고 격리 · 틀 금지 · Referer 없음 · 검색 제외. 같은 요청은 같은 링크', async () => {
    const file = await upload('메모.txt', '첫 판 <script>alert(1)</script>');
    const requestId = randomUUID();
    const made = ok(await share(file.id, { requestId }), 201);
    assert.match(made.path, /^\/share\/f\/[0-9a-f-]{36}\.[\w-]{43}$/);
    assert.deepEqual(
      [made.fileId, made.revision, made.latestRevision, made.live],
      [file.id, 1, 1, true],
    );
    assert.equal(ok(await share(file.id, { requestId }), 201).id, made.id);

    const res = await open(made.path);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.text, '첫 판 <script>alert(1)</script>');
    assert.equal(res.header('content-type'), 'text/plain; charset=utf-8');
    assert.match(String(res.header('content-disposition')), /^inline/);
    assert.match(
      String(res.header('content-security-policy')),
      /^sandbox;.*frame-ancestors 'none'$/,
    );
    assert.equal(res.header('x-content-type-options'), 'nosniff');
    assert.equal(res.header('x-frame-options'), 'DENY');
    assert.equal(res.header('referrer-policy'), 'no-referrer');
    assert.equal(res.header('x-robots-tag'), 'noindex, nofollow');
    assert.match(String(res.header('cache-control')), /no-store/);

    const list = ok(await api.get(`/api/drive/shares?fileId=${file.id}`, owner));
    assert.deepEqual(
      list.shares.map((s: Json) => [s.id, s.path]),
      [[made.id, made.path]],
    );
  });

  test('버전은 만든 때로 고정: 새 버전이 올라와도 링크는 옛 버전, 목록에 마지막 버전이 보인다', async () => {
    const file = await upload('고정.txt', '판 하나');
    const first = ok(await share(file.id), 201);
    const query = new URLSearchParams({ version: String(file.version) });
    const next = await send(`/api/drive/files/${file.id}/revisions?${query}`, Buffer.from('판 둘'));
    assert.equal(next.status, 201, await next.clone().text());

    assert.equal((await open(first.path)).text, '판 하나');
    const listed = ok(await api.get(`/api/drive/shares?fileId=${file.id}`, owner));
    const line = listed.shares.find((s: Json) => s.id === first.id);
    assert.deepEqual([line.revision, line.latestRevision], [1, 2]);

    const now = ok(await share(file.id), 201);
    assert.equal(now.revision, 2);
    assert.equal((await open(now.path)).text, '판 둘');
    const old = ok(await share(file.id, { revision: 1 }), 201);
    assert.equal((await open(old.path)).text, '판 하나');
    const missing = await share(file.id, { revision: 9 });
    assert.equal(missing.status, 422, missing.text);
    assert.equal(missing.json().reason, 'no_revision');
  });

  test('HTML은 격리해서, 문서는 글로, 그 밖의 형식은 내려받기로', async () => {
    const page = await upload('발표.html', '<h1>발표</h1><script>1</script>');
    const html = await open(ok(await share(page.id), 201).path);
    assert.equal(html.header('content-type'), 'text/html; charset=utf-8');
    assert.match(String(html.header('content-security-policy')), /^sandbox allow-scripts/);
    assert.doesNotMatch(String(html.header('content-security-policy')), /allow-same-origin/);
    assert.match(String(html.header('content-security-policy')), /frame-ancestors 'none'$/);

    const data = await upload('표.json', '{"a":1}');
    const json = await open(ok(await share(data.id), 201).path);
    assert.match(String(json.header('content-disposition')), /^attachment/);

    const doc = ok(
      await api.request('POST', '/api/drive/docs', owner, {
        requestId: randomUUID(),
        name: `${mark} 계획`,
      }),
      201,
    );
    const saved = ok(
      await api.request('POST', `/api/drive/files/${doc.id}/doc-revisions`, owner, {
        version: doc.version,
        body: '# 계획\n- 하나',
      }),
      201,
    );
    const docShare = ok(await share(doc.id), 201);
    assert.equal(docShare.revision, saved.revision);
    const read = await open(docShare.path);
    assert.equal(read.text, '# 계획\n- 하나');
    assert.equal(read.header('content-type'), 'text/plain; charset=utf-8');
  });

  test('서명이 틀리거나 결과물 링크의 열쇠로 만든 토큰이면 404', async () => {
    const file = await upload('서명.txt', '서명');
    const made = ok(await share(file.id), 201);
    const token = made.path.replace('/share/f/', '');
    const [id] = token.split('.');
    assert.equal((await open(`${id}.${'A'.repeat(43)}`)).status, 404);
    assert.equal((await open('아무거나')).status, 404);
    // 같은 토큰을 결과물 공유의 열기로 보내도 열리지 않는다 (열쇠가 다르다)
    assert.equal((await api.get(`/api/output-shares/open/${token}`)).status, 404);
  });

  test('끄면 바로 닫히고 목록에서 빠진다. 기간이 지나도 404', async () => {
    const file = await upload('끌 것.txt', '끄기');
    const made = ok(await share(file.id), 201);
    const ended = ok(await api.request('POST', `/api/drive/shares/${made.id}/end`, owner));
    assert.equal(ended.live, false);
    assert.equal((await open(made.path)).status, 404);
    ok(await api.request('POST', `/api/drive/shares/${made.id}/end`, owner));
    const list = ok(await api.get('/api/drive/shares', owner));
    assert.ok(!list.shares.some((s: Json) => s.id === made.id));
    assert.equal(
      (await api.request('POST', `/api/drive/shares/${randomUUID()}/end`, owner)).status,
      404,
    );

    const old = ok(await share(file.id, { days: 1 }), 201);
    await api.service(Database).sql`
      UPDATE drive.file_shares SET created_at = now() - interval '2 days',
        expires_at = now() - interval '1 day' WHERE id = ${old.id}`;
    assert.equal((await open(old.path)).status, 404);
  });

  test('파일이나 위 폴더가 휴지통에 가면 열리지 않고, 휴지통의 파일은 새로 공유하지 못한다', async () => {
    const file = await upload('휴지통.txt', '버림');
    const made = ok(await share(file.id), 201);
    const trashed = ok(
      await api.request('POST', `/api/drive/files/${file.id}/trash`, owner, {
        version: file.version,
      }),
    );
    assert.equal((await open(made.path)).status, 404);
    const again = await share(file.id);
    assert.equal(again.status, 422, again.text);
    assert.equal(again.json().reason, 'file_trashed');
    ok(
      await api.request('POST', `/api/drive/files/${file.id}/restore`, owner, {
        version: trashed.version,
      }),
    );
    assert.equal((await open(made.path)).status, 200);

    const box = ok(
      await api.request('POST', '/api/drive/folders', owner, {
        requestId: randomUUID(),
        name: `${mark} 상자`,
      }),
      201,
    );
    const inner = ok(
      await api.request('POST', '/api/drive/folders', owner, {
        requestId: randomUUID(),
        name: '안쪽',
        parentId: box.id,
      }),
      201,
    );
    const deep = await upload('깊은.txt', '깊음', inner.id);
    const deepShare = ok(await share(deep.id), 201);
    assert.equal((await open(deepShare.path)).status, 200);
    ok(
      await api.request('POST', `/api/drive/folders/${box.id}/trash`, owner, {
        version: box.version,
      }),
    );
    assert.equal((await open(deepShare.path)).status, 404);
    assert.equal((await share(deep.id)).status, 404);
  });

  test('기간은 1 · 7 · 30일 중 하나 (422), 없는 파일은 404', async () => {
    const file = await upload('기간.txt', '기간');
    const wrong = await share(file.id, { days: 3 });
    assert.equal(wrong.status, 422, wrong.text);
    assert.equal(wrong.json().reason, 'share_days');
    assert.equal((await share(randomUUID())).status, 404);
    assert.equal((await share(file.id, { days: 31 })).status, 400);
  });
});
