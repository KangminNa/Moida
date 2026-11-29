import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type TestUser } from '../../../testing/api-client';
import { BlobStore, Database, SystemActor } from '../../platform';
import { AppCode } from './app-code';
import { AppCodeConvertService } from './app-code-convert.service';

// 템플릿 앱 전환 (2026-11-28, 스토어 14 A5): 템플릿 버전이 보이던 앱에 같은 데이터를 그리는 정적 버전을 한 번 쌓는다.
// 템플릿 버전은 이제 API로 만들 수 없어(422) 옛 버전을 DB에 직접 넣어 둔다.

type Json = Record<string, unknown>;
const mark = randomUUID().slice(0, 6);
let api: ApiClient;
let owner: TestUser;

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
});

after(() => api.close());

/** 공개 앱 하나와 공개 글 하나 */
async function publicApp(slug: string): Promise<Json> {
  const app = ok(
    await api.request('POST', '/api/apps', owner, {
      requestId: randomUUID(),
      name: `전환 ${slug}`,
      slug,
    }),
    201,
  );
  return ok(
    await api.request('PATCH', `/api/apps/${app.id}`, owner, {
      version: app.version,
      visibility: 'public',
    }),
  );
}

/** 템플릿 앱 시절의 버전을 보이는 버전으로 넣는다 (선언서 없음 · render 없음 = 템플릿) */
async function legacy(app: Json, manifest: Json | null): Promise<void> {
  const blobs = api.service(BlobStore);
  const entry = async (name: string, text: string, mime: string) => {
    const bytes = Buffer.from(text);
    const blob = await blobs.save(bytes, mime);
    return { name, blobHash: blob.hash, mime, sizeBytes: bytes.length };
  };
  const files = [
    await entry('index.html', '<h1>{{app.name}}</h1>{{#posts}}{{title}}{{/posts}}', 'text/html'),
    await entry('logo.png', 'PNG', 'image/png'),
    await entry('style.css', 'h1{color:red}', 'text/css'),
    ...(manifest ? [await entry('moida.json', JSON.stringify(manifest), 'application/json')] : []),
  ].sort((a, b) => (a.name < b.name ? -1 : 1));
  const { sql } = api.service(Database);
  const appId = String(app.id);
  await sql`
    INSERT INTO blog.app_code_versions (id, app_id, space_id, seq, files, source)
    SELECT ${randomUUID()}, id, space_id, 1, ${sql.json(files)}, 'upload' FROM blog.apps WHERE id = ${appId}`;
  await sql`
    UPDATE blog.apps SET code_seq = 1, code_versions = 1,
      code_manifest = ${sql.json({ ...(manifest ?? {}), render: 'template' })}
    WHERE id = ${appId}`;
}

describe('템플릿 앱 전환', () => {
  test('보이던 템플릿 버전 위에 정적 버전을 쌓아 바로 보인다: 공개 그대로, 그림 · 선언서는 남고 HTML은 시작 코드', async () => {
    const app = await publicApp(`conv-a-${mark}`);
    await legacy(app, { moida: 1, hosts: ['fonts.googleapis.com'], members: true });
    const convert = api.service(AppCodeConvertService);
    assert.ok((await convert.convertAll(new SystemActor())) >= 1);
    // 한 번만: 이미 정적 버전이 보이면 아무것도 하지 않는다
    assert.equal(await convert.convertAll(new SystemActor()), 0);

    const detail = ok(await api.get(`/api/apps/${app.id}/code`, owner));
    assert.deepEqual([detail.current, detail.latest, detail.pending], [2, 2, null]);
    const [version] = detail.versions as Json[];
    assert.deepEqual([version?.source, version?.note], ['starter', AppCode.CONVERTED_NOTE]);
    const names = (detail.files as Json[]).map((f) => f.name).sort();
    assert.deepEqual(names, [
      'app.css',
      'app.js',
      'icon.svg',
      'index.html',
      'logo.png',
      'moida.json',
      'style.css',
    ]);

    // 방문자 화면: 공개 그대로, Mustache 없는 첫 화면, 앞 선언서의 바깥 주소 · 회원
    const screen = ok(await api.get(`/api/apps/site/${app.slug}/screen?path=`));
    assert.equal(screen.seq, 2);
    assert.ok(!String((screen.static as Json).text).includes('{{'));
    assert.deepEqual(screen.hosts, ['fonts.googleapis.com']);
    assert.equal(((screen.data as Json).app as Json).members, true);

    // 옛 템플릿 버전은 다시 공개하지 못한다
    const back = await api.request('POST', `/api/apps/${app.id}/code/current`, owner, {
      version: (
        (ok(await api.get('/api/apps', owner)).apps as Json[]).find((a) => a.id === app.id) as Json
      ).version,
      seq: 1,
    });
    assert.equal(back.status, 422, back.text);
  });

  test('선언서가 없던 템플릿 앱도 정적 앱이 된다', async () => {
    const app = await publicApp(`conv-b-${mark}`);
    await legacy(app, null);
    await api.service(AppCodeConvertService).convertAll(new SystemActor());
    const detail = ok(await api.get(`/api/apps/${app.id}/code`, owner));
    assert.equal(detail.current, 2);
    const shown = ok(await api.get(`/api/apps/site/${app.slug}/screen?path=`));
    assert.deepEqual(shown.hosts, []);
  });
});

describe('옛 커뮤니티 종류 앱 (2026-11-28: 회원 글은 선언서의 community)', () => {
  test('종류만 community인 앱에 members · community를 켠 버전을 쌓아 바로 보이고, 한 번만 한다', async () => {
    // 코드가 없는 앱 (시작 코드 위에) · 코드가 있는 앱 (보이는 버전 위에)
    const bare = ok(
      await api.request('POST', '/api/apps', owner, {
        requestId: randomUUID(),
        kind: 'community',
        name: '옛 모임',
        slug: `old-club-${mark}`,
      }),
      201,
    );
    const coded = ok(
      await api.request('POST', '/api/apps', owner, {
        requestId: randomUUID(),
        kind: 'community',
        name: '옛 모임 코드',
        slug: `old-coded-${mark}`,
      }),
      201,
    );
    ok(
      await api.request('POST', `/api/apps/${coded.id}/code/starter`, owner, {
        version: coded.version,
      }),
    );
    const listed = async () =>
      (ok(await api.get('/api/apps', owner)).apps as Json[]).filter(
        (a) => a.id === bare.id || a.id === coded.id,
      );
    for (const app of await listed()) assert.equal(app.community, false, '선언 전에는 받지 않는다');

    const convert = api.service(AppCodeConvertService);
    assert.ok((await convert.markCommunities(new SystemActor())) >= 2);
    for (const app of await listed()) {
      assert.deepEqual([app.members, app.community], [true, true], String(app.slug));
      const detail = ok(await api.get(`/api/apps/${app.id}/code`, owner));
      assert.equal(detail.current, detail.latest);
      const top = (detail.versions as Json[]).find((v) => v.seq === detail.current) as Json;
      assert.equal(top.note, AppCode.COMMUNITY_NOTE);
    }
    assert.equal(await convert.markCommunities(new SystemActor()), 0, '다시 돌려도 쌓지 않는다');
  });
});
