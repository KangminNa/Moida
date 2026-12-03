import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { AppCodeBundle } from './app-code-bundle';
import { AppManifest } from './app-manifest';

// 앱 코드가 지도 회사 스크립트를 직접 넣지 못하게 (2026-11-25, docs/지도.md MP-1). 거절 목록은 지도 플러그인의 회사 목록과 같아야 한다:
// 서버는 src 밖을 가져오지 않아 목록을 옮겨 적고, 이 테스트가 plugins/map/providers.json의 sdkHosts와 맞춰 본다

const providers = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../../../plugins/map/providers.json'), 'utf8'),
) as { providers: Record<string, { sdkHosts: string[] }> };
const sdkHosts = Object.values(providers.providers).flatMap((p) => p.sdkHosts);

describe('AppManifest 바깥 주소의 지도 회사', () => {
  test('지도 플러그인의 회사 스크립트 호스트는 모두 거절한다 (moida.map으로)', () => {
    assert.ok(sdkHosts.length > 0);
    for (const host of sdkHosts)
      assert.throws(
        () => AppManifest.of(JSON.stringify({ moida: 1, hosts: [host] })),
        /moida\.map/,
        host,
      );
  });

  test('지도와 상관없는 호스트(글꼴)는 받는다', () => {
    const manifest = AppManifest.of('{"moida":1,"hosts":["fonts.googleapis.com"]}');
    assert.deepEqual(manifest.hosts, ['fonts.googleapis.com']);
  });
});

// 옛 이름의 선언서 (2026-11-28 이름 cairn → moida): 그 전에 만든 앱 코드의 cairn.json과 데이터 약속 칸 cairn도 읽는다
describe('옛 이름의 선언서', () => {
  test('moida.json이 없을 때만 cairn.json을 선언서로 읽는다', () => {
    const has = (names: string[]) => (n: string) => names.includes(n);
    assert.equal(AppCodeBundle.manifestName(has(['index.html', 'cairn.json'])), 'cairn.json');
    assert.equal(AppCodeBundle.manifestName(has(['moida.json', 'cairn.json'])), 'moida.json');
    assert.equal(AppCodeBundle.manifestName(has(['index.html'])), 'moida.json');
  });

  test('데이터 약속은 옛 칸 이름(cairn)도 받는다', () => {
    assert.equal(AppManifest.of('{"cairn":1,"render":"static"}').render, 'static');
    assert.throws(() => AppManifest.of('{"cairn":2}'), /데이터 약속/);
  });
});

// 앱 모듈 (2026-11-28, docs/스토어.md 15장): moida.json의 modules = 플러그인 이름 → 앱마다 설정
describe('AppManifest 모듈 (modules)', () => {
  test('적은 모듈과 설정을 그대로, 적지 않으면 null (옛 앱: 켜진 플러그인 모두)', () => {
    const declared = AppManifest.of('{"modules":{"map":{},"email":{"double":true,"from":"소식"}}}');
    assert.deepEqual(declared.toJSON().modules, {
      map: {},
      email: { double: true, from: '소식' },
    });
    assert.equal(AppManifest.of('{}').modules, null);
    assert.equal(AppManifest.stored(declared.toJSON()).modules?.email?.from, '소식');
  });

  test('플러그인 이름이 아니거나 설정이 객체 · 글자 · 수 · 참거짓이 아니면 422', () => {
    for (const bad of [
      '{"modules":[]}',
      '{"modules":{"Map":{}}}',
      '{"modules":{"map":[1]}}',
      '{"modules":{"map":{"k":{"deep":1}}}}',
      `{"modules":{"map":{"k":"${'가'.repeat(501)}"}}}`,
    ])
      assert.throws(() => AppManifest.of(bad), /모듈/, bad);
  });
});

// 앱 함수 (docs/앱함수.md): functions · outbound · secrets의 모양과 코드 파일
describe('AppManifest 함수', () => {
  const of = (raw: object) => AppManifest.of(JSON.stringify(raw));

  test('함수 · 나갈 주소 · 비밀 이름을 읽고 기본 call은 member다', () => {
    const m = of({
      tables: { orders: { columns: { total: 'int' }, read: 'owner', write: 'owner' } },
      functions: {
        pay: { call: 'member' },
        nightly: { call: false, schedule: { daily: '03:10', time_zone: 'Asia/Seoul' } },
        sync: { on: ['orders.insert'], webhook: true },
      },
      outbound: ['api.toss.im'],
      secrets: ['TOSS_KEY'],
    });
    const json = m.toJSON();
    assert.equal(json.functions.sync?.call, 'member');
    assert.deepEqual(json.functions.nightly?.schedule, { daily: '03:10', time_zone: 'Asia/Seoul' });
    assert.deepEqual(json.outbound, ['api.toss.im']);
    assert.deepEqual(json.secrets, ['TOSS_KEY']);
  });

  test('틀린 선언은 거절한다', () => {
    assert.throws(() => of({ functions: { Pay: {} } }), /함수 이름/);
    assert.throws(() => of({ functions: { a: { call: 'visitor', as: 'app' } } }), /as는/);
    assert.throws(() => of({ functions: { a: { as: 'admin' } } }), /as는/);
    assert.equal(of({ functions: { a: { as: 'app' } } }).toJSON().functions.a?.as, 'app');
    assert.throws(() => of({ functions: { a: { call: 'anyone' } } }), /call/);
    assert.throws(() => of({ functions: { a: { schedule: { every_minutes: 1 } } } }), /schedule/);
    assert.throws(() => of({ functions: { a: { schedule: { daily: '25:00' } } } }), /schedule/);
    assert.throws(
      () => of({ functions: { a: { schedule: { daily: '01:00', time_zone: 'Mars/Base' } } } }),
      /time_zone/,
    );
    assert.throws(() => of({ functions: { a: { on: ['ghost.insert'] } } }), /선언하지 않은 표/);
    assert.throws(() => of({ functions: { a: {} }, outbound: ['*.example.com'] }), /outbound/);
    assert.throws(() => of({ functions: { a: {} }, outbound: ['10.0.0.1'] }), /outbound/);
    assert.throws(() => of({ functions: { a: {} }, secrets: ['lower'] }), /secrets/);
    assert.throws(() => of({ outbound: ['api.example.com'] }), /함수\(functions\)가 있을 때만/);
  });

  test('묶음에 함수 코드 파일이 있어야 하고, functions/ 아래 파일의 해시를 모은다', () => {
    const entry = (name: string) => ({
      name,
      blobHash: 'a'.repeat(64),
      mime: 'text/plain',
      sizeBytes: 10,
    });
    const manifest = '{"functions":{"pay":{}}}';
    const missing = AppCodeBundle.files([entry('index.html'), entry('moida.json')]);
    assert.throws(() => AppCodeBundle.of(missing, manifest), /functions\/pay\.ts/);
    const files = AppCodeBundle.files([
      entry('index.html'),
      entry('moida.json'),
      entry('functions/pay.ts'),
      entry('functions/lib/money.ts'),
    ]);
    const bundle = AppCodeBundle.of(files, manifest);
    assert.deepEqual(Object.keys(bundle.manifest.functions.code).sort(), [
      'functions/lib/money.ts',
      'functions/pay.ts',
    ]);
    assert.equal(AppCodeBundle.isPrivate('functions/pay.ts'), true);
    assert.equal(AppCodeBundle.isPrivate('index.html'), false);
  });
});

// 공개하는 표 (2026-12-01): publish는 true · false만, true면 status는 Moida가 붙이는 칸이다
describe('AppManifest 공개하는 표', () => {
  const of = (raw: object) => AppManifest.of(JSON.stringify(raw));
  const table = { columns: { title: 'text' }, read: 'anyone', write: 'admin' };

  test('publish를 읽어 선언에 싣는다. 없거나 false면 싣지 않는다', () => {
    const published = of({ tables: { posts: { ...table, publish: true } } });
    assert.equal(published.toJSON().tables.posts?.publish, true);
    const plain = of({ tables: { posts: table } }).toJSON().tables.posts ?? {};
    assert.equal('publish' in plain, false);
    const status = of({ tables: { posts: { ...table, columns: { status: 'text' } } } });
    assert.equal(status.tables.posts?.columns.status, 'text', '공개하지 않는 표는 status를 쓴다');
  });

  test('틀린 publish와 공개하는 표의 status 칸은 거절한다', () => {
    assert.throws(() => of({ tables: { posts: { ...table, publish: 'yes' } } }), /publish/);
    assert.throws(
      () => of({ tables: { posts: { ...table, columns: { status: 'text' }, publish: true } } }),
      /쓸 수 없는 칸 이름/,
    );
  });
});
