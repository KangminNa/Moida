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
