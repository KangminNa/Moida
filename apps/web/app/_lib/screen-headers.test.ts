import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SCREEN_HEADERS, SERVER_ISOLATED_ROUTES, WEB_ROUTES } from './screen-headers.ts';

// 웹 화면의 보안 머리글과 그 머리글을 붙이는 경로 (next.config.ts가 붙인다).
// 콘솔 경로에서 빠지면 겹쳐 누르기(clickjacking)를 막지 못한다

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

  test('콘솔 · 검색은 화면 머리글을 받는다', () => {
    for (const route of ['admin', 'search']) assert.ok(WEB_ROUTES.includes(route), route);
  });
});
