import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { type PluginAppSetting, RuleViolation } from '../../platform';
import { AppModulesSpec } from './app-module-spec';

// 모듈 설정 값을 플러그인의 설정 칸(목록 파일 app.settings)과 맞춰 보기 (2026-11-29, 스토어 15.3)

const field = (key: string, type: string, options: string[] = []): PluginAppSetting => ({
  key,
  label: key,
  type,
  options,
  help: '',
});
const catalog = new Map<string, readonly PluginAppSetting[] | null>([
  [
    'map',
    [
      field('provider', 'select', ['kakao', 'naver']),
      field('cluster', 'bool'),
      field('title', 'text'),
    ],
  ],
  ['email', null],
]);

describe('AppModulesSpec.assertKnown', () => {
  test('칸 · 타입 · 고르기가 맞으면 지난다 (선언이 없거나 빈 모듈도)', () => {
    AppModulesSpec.assertKnown(null, catalog);
    AppModulesSpec.assertKnown(
      { map: { provider: 'kakao', cluster: true, title: '지도' }, email: {} },
      catalog,
    );
  });

  test('들어 있지 않은 플러그인은 보지 않는다', () => {
    AppModulesSpec.assertKnown({ weather: { anything: 1 } }, catalog);
  });

  test('모르는 칸 · 타입이 다른 값 · 고르기 밖의 값은 어긋난 곳을 모두 적어 거절한다', () => {
    assert.throws(
      () =>
        AppModulesSpec.assertKnown(
          { map: { provider: 'google', cluster: 'yes', title: 3, zoom: 10 } },
          catalog,
        ),
      (error: unknown) => {
        assert.ok(error instanceof RuleViolation);
        assert.equal(
          error.message,
          '모듈 설정이 플러그인과 맞지 않아요: map.provider: kakao · naver 가운데 하나예요 외',
        );
        assert.deepEqual(error.problems, [
          'map.provider: kakao · naver 가운데 하나예요',
          'map.cluster: 참거짓(true · false)으로 적어요',
          'map.title: 글자로 적어요',
          'map.zoom: 플러그인에 없는 설정 칸이에요',
        ]);
        return true;
      },
    );
  });

  test('앱 모듈 칸이 없는 플러그인에 설정을 적으면 모르는 칸이다', () => {
    assert.throws(
      () => AppModulesSpec.assertKnown({ email: { from: 'me' } }, catalog),
      /email\.from: 플러그인에 없는 설정 칸이에요/,
    );
  });
});
