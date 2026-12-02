import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, ApiResult, TestUser } from '../../../testing/api-client';

// /api/apps (스토어 1단계): 앱 목록 · 머리 · 아이콘은 누구나(방문자는 공개 앱만), 만들기 · 고치기 · 지우기 · 아이콘은 관리자만.
// 비공개 앱의 글 · 메뉴 · 호 · 사진 · 아이콘은 방문자에게 없는 것과 같다 (원칙 5).

type Json = Record<string, unknown>;

/** 앞부분만 PNG인 그림 (서버는 그림을 풀지 않는다) */
const png = () =>
  Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(32)]);

let api: ApiClient;
let owner: TestUser;
/** write 권한을 준 기기의 Bearer 머리글. 관리 일은 이 기기에게도 막혀야 한다 */
let writer: Readonly<Record<string, string>>;
const mark = randomUUID().slice(0, 6);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const createApp = (body: Json, as = owner, headers: Record<string, string> = {}) =>
  api.request('POST', '/api/apps', as, { requestId: randomUUID(), ...body }, headers);

/** 관리자가 만든 앱 하나 (비공개) */
async function newApp(slug: string, more: Json = {}): Promise<Json> {
  return ok(await createApp({ kind: 'blog', name: `앱 ${slug}`, slug, ...more }), 201);
}

async function setVisibility(app: Json, visibility: string): Promise<Json> {
  return ok(
    await api.request('PATCH', `/api/apps/${app.id}`, owner, { version: app.version, visibility }),
  );
}

/** 아이콘 올리기: 본문이 그림 파일 그대로라 fetch로 직접 보낸다 */
async function putIcon(app: Json, body: Buffer | string, type: string, as = owner) {
  const res = await fetch(`${api.baseUrl}/api/apps/${app.id}/icon?version=${app.version}`, {
    method: 'PUT',
    headers: { 'content-type': type, ...(as.header ? { cookie: as.header } : {}) },
    body,
  });
  return new ApiResult(res.status, await res.text(), res.headers);
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, `app-writer-${mark}`)}` };
});
after(() => api.close());

describe('앱 (/api/apps)', () => {
  test('관리자가 만들면 비공개로 시작한다 (시작 메뉴는 없다, 2026-12-02). 같은 requestId는 한 번', async () => {
    const requestId = randomUUID();
    const body = { requestId, kind: 'blog', name: '개발 블로그', slug: `dev-${mark}` };
    const made = ok(await api.request('POST', '/api/apps', owner, body), 201);
    const again = ok(await api.request('POST', '/api/apps', owner, body), 201);
    assert.equal(again.id, made.id, '같은 requestId는 처음 것');
    assert.deepEqual(
      [made.kind, made.visibility, made.iconUrl, made.counts],
      ['blog', 'private', null, null],
    );
    const listed = (ok(await api.get('/api/apps', owner)).apps as Json[]).find(
      (a) => a.id === made.id,
    );
    assert.deepEqual(listed?.counts, { pages: 0 });
  });

  test('비공개 앱은 방문자 · write 기기에게 목록 · 머리 · 아이콘 어디에도 없다 (404)', async () => {
    const app = await newApp(`hidden-${mark}`);
    for (const headers of [{}, writer]) {
      const seen = ok(await api.request('GET', '/api/apps', TestUser.visitor, undefined, headers));
      assert.equal(
        (seen.apps as Json[]).some((a) => a.slug === app.slug),
        false,
      );
      for (const path of [`/api/apps/by-slug/${app.slug}`, `/api/apps/by-slug/${app.slug}/icon`])
        assert.equal(
          (await api.request('GET', path, TestUser.visitor, undefined, headers)).status,
          404,
        );
    }
    assert.equal((await api.get(`/api/apps/by-slug/${app.slug}`, owner)).status, 200);
  });

  test('공개로 바꾸면 방문자도 본다 (공개 여부는 싣지 않고 id는 싣는다: S5b). 낡은 version은 409', async () => {
    const app = await newApp(`open-${mark}`, { description: '공개할 앱' });
    const opened = await setVisibility(app, 'public');
    const seen = ok(await api.get(`/api/apps/by-slug/${app.slug}`));
    assert.deepEqual(seen, {
      id: app.id,
      kind: 'blog',
      name: app.name,
      slug: app.slug,
      description: '공개할 앱',
      iconUrl: null,
      home: false,
      url: `/${app.slug}`,
      members: false,
      community: false,
      theme: null,
      // 모듈을 선언하지 않은 앱 (2026-11-28 앱 모듈): moida.js가 켜진 플러그인을 모두 붙인다
      modules: null,
    });
    const listed = (ok(await api.get('/api/apps')).apps as Json[]).find((a) => a.slug === app.slug);
    assert.deepEqual(listed, seen);
    const stale = await api.request('PATCH', `/api/apps/${app.id}`, owner, {
      version: app.version,
      name: '늦은 고침',
    });
    assert.equal(stale.status, 409);
    // 낡은 version의 409는 stale로 알린다: 화면이 "이미 바뀐 …"으로 바꿔 말하는 것은 이때뿐
    assert.equal(stale.json().stale, true);
    assert.equal(opened.version, Number(app.version) + 1);
  });

  test('방문자와 write 기기는 만들지도 고치지도 지우지도 못한다 (403)', async () => {
    const app = await newApp(`guard-${mark}`);
    for (const headers of [{}, writer]) {
      const as = TestUser.visitor;
      const body = { kind: 'blog', name: '막힘', slug: `no-${mark}` };
      assert.equal((await createApp(body, as, headers)).status, 403);
      const edit = { version: app.version, visibility: 'public' };
      assert.equal(
        (await api.request('PATCH', `/api/apps/${app.id}`, as, edit, headers)).status,
        403,
      );
      const del = { version: app.version };
      assert.equal(
        (await api.request('POST', `/api/apps/${app.id}/delete`, as, del, headers)).status,
        403,
      );
    }
  });

  test('주소: 형식 · 못 쓰는 이름은 422, 겹치면 409. 종류가 틀리면 422, 종류 없이도 만든다', async () => {
    for (const slug of ['A', 'x', 'has space', '한글', '-dash', 'admin', 'posts', 'api'])
      assert.equal((await createApp({ kind: 'blog', name: '틀림', slug })).status, 422, slug);
    await newApp(`taken-${mark}`);
    const taken = await createApp({ kind: 'blog', name: '겹침', slug: `taken-${mark}` });
    assert.equal(taken.status, 409);
    // 다른 뜻의 409에는 stale이 없다: 화면이 서버의 까닭을 그대로 보인다
    assert.equal(taken.json().stale, undefined);
    assert.match(taken.text, /이미 쓰는 앱 주소/);
    assert.equal((await createApp({ kind: 'shop', name: '종류', slug: `k-${mark}` })).status, 422);
    const page = ok(await createApp({ kind: 'page', name: '지도', slug: `map-${mark}` }), 201);
    assert.equal(page.kind, 'page');
    // 종류를 보내지 않으면 기본값 칸
    const plain = ok(await createApp({ name: '그냥 앱', slug: `plain-${mark}` }), 201);
    assert.equal(plain.kind, 'blog');
  });

  test('아이콘: 관리자만 그림만 올린다. 공개 앱이면 누구나 보고, 지우면 404', async () => {
    let app = await newApp(`icon-${mark}`);
    assert.equal((await putIcon(app, png(), 'image/png', TestUser.visitor)).status, 403);
    assert.equal((await putIcon(app, '<svg/>', 'image/svg+xml')).status, 415);
    app = ok(await putIcon(app, png(), 'image/png'));
    assert.match(String(app.iconUrl), new RegExp(`^/api/apps/by-slug/${app.slug}/icon\\?v=`));
    assert.equal((await api.get(`/api/apps/by-slug/${app.slug}/icon`)).status, 404, '비공개');
    app = await setVisibility(app, 'public');
    const icon = await api.get(`/api/apps/by-slug/${app.slug}/icon`);
    assert.equal(icon.status, 200);
    assert.equal(icon.header('content-security-policy'), 'sandbox');
    app = ok(
      await api.request('POST', `/api/apps/${app.id}/icon/delete`, owner, {
        version: app.version,
      }),
    );
    assert.equal(app.iconUrl, null);
    assert.equal((await api.get(`/api/apps/by-slug/${app.slug}/icon`)).status, 404);
  });

  test('지우기: 빈 앱은 지우고, 없는 앱이 된다', async () => {
    const app = await newApp(`gone-${mark}`);
    const gone = await api.request('POST', `/api/apps/${app.id}/delete`, owner, {
      version: app.version,
    });
    assert.equal(gone.status, 204, gone.text);
    assert.equal((await api.get(`/api/apps/by-slug/${app.slug}`, owner)).status, 404);
  });
});
