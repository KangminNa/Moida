import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  APP_SCREEN_ROOTS,
  isAppScreenRoot,
  isMemberScreen,
  SCREEN_HEADERS,
  SERVER_ISOLATED_ROUTES,
  WEB_ROUTES,
} from './screen-headers.ts';

// 웹 화면의 보안 머리글과 그 머리글을 붙이는 경로 (next.config.ts · proxy.ts가 함께 쓴다).
// 앱 화면(/<앱>/…)에 화면 머리글이 붙으면 콘솔의 미리 보기가 막히고, 콘솔 경로에서 빠지면 겹쳐 누르기(clickjacking)를 막지 못한다

describe('화면 머리글', () => {
  const header = (key: string) => SCREEN_HEADERS.find((h) => h.key === key)?.value ?? '';

  test('다른 사이트가 겹쳐 놓지 못하고, 형식을 짐작하지 않고, 폼은 이 사이트로만', () => {
    assert.match(header('Content-Security-Policy'), /frame-ancestors 'none'/);
    assert.match(header('Content-Security-Policy'), /form-action 'self'/);
    assert.equal(header('X-Frame-Options'), 'DENY');
    assert.equal(header('X-Content-Type-Options'), 'nosniff');
  });
});

describe('경로', () => {
  test('웹 경로와 서버가 격리하는 경로는 겹치지 않는다', () => {
    for (const route of SERVER_ISOLATED_ROUTES)
      assert.equal(WEB_ROUTES.includes(route), false, route);
  });

  test('앱 도메인에서 앱 화면이 되는 경로는 첫 화면 · /posts · /m (웹 경로 안의 것)', () => {
    for (const root of APP_SCREEN_ROOTS) assert.ok(WEB_ROUTES.includes(root), root);
    assert.equal(isAppScreenRoot('/'), true);
    assert.equal(isAppScreenRoot('/posts/첫-글'), true);
    assert.equal(isAppScreenRoot('/m/news'), true);
    assert.equal(isAppScreenRoot('/admin'), false);
    assert.equal(isAppScreenRoot('/cafe'), false, '앱 주소는 앱 화면의 격리 머리글을 받는다');
    assert.equal(isAppScreenRoot('/postsx'), false, '앞부분이 같은 다른 이름');
  });

  test('회원 고정 화면은 /_ 과 /_/… 만', () => {
    assert.equal(isMemberScreen('/_'), true);
    assert.equal(isMemberScreen('/_/login'), true);
    assert.equal(isMemberScreen('/_x'), false);
    assert.equal(isMemberScreen('/cafe/_/login'), false);
  });
});
