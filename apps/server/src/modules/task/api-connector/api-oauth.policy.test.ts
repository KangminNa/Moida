import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ApiOAuth } from './api-oauth.policy';
import { ApiSpec } from './api-spec.policy';

// API 커넥터 정의서의 OAuth 로그인 (2026-11-29). DB 없이 돈다.

const ops = [{ name: 'me', title: '나', effect: 'read', method: 'GET', path: '/me' }];
const spec = (auth: unknown) =>
  ApiSpec.from({ base: 'https://api.example.com/v1', auth, operations: ops });

describe('ApiOAuth', () => {
  test('세 모양: 찾게 둠 · issuer · 주소 둘 (client_auth는 주소 둘일 때만)', () => {
    const found = spec({ type: 'oauth' }).oauth;
    assert.equal(found?.discovers, true);
    assert.equal(found?.host, null);
    const issuer = spec({ type: 'oauth', issuer: 'https://login.example.com' }).oauth;
    assert.deepEqual([issuer?.discovers, issuer?.host], [false, 'login.example.com']);
    const direct = spec({
      type: 'oauth',
      authorize_url: 'https://login.example.com/oauth/authorize',
      token_url: 'https://login.example.com/oauth/token',
      client_auth: 'basic',
    }).oauth;
    assert.equal(direct?.clientAuthMethod, 'client_secret_basic');
    assert.throws(() => spec({ type: 'oauth', authorize_url: 'https://a.example.com/x' }), /함께/);
    assert.throws(() => spec({ type: 'oauth', client_auth: 'post' }), /적을 때만/);
    assert.throws(() => spec({ type: 'oauth', issuer: 'http://login.example.com' }), /https/);
  });

  test('범위 · 더 보낼 값: 일반 매개변수만, 예약된 칸은 막는다. 저장 모양은 다시 읽어도 같다', () => {
    const s = spec({
      type: 'oauth',
      scopes: ['read', 'write'],
      extra_params: { access_type: 'offline', prompt: 'consent', include_granted_scopes: true },
    });
    assert.equal(s.oauth?.scope, 'read write');
    assert.deepEqual(s.oauth?.params, {
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    });
    assert.deepEqual(ApiSpec.from(s.json()).json(), s.json());
    for (const key of ApiOAuth.RESERVED)
      assert.throws(() => spec({ type: 'oauth', extra_params: { [key]: 'x' } }), /서버가 정하는/);
    assert.throws(() => spec({ type: 'oauth', extra_params: { foo: 'x' } }), /받는 칸은/);
    assert.throws(() => spec({ type: 'oauth', scopes: ['a b'] }), /범위 이름/);
  });

  test('OAuth면 Authorization 머리글은 정의서가 적지 못한다 (다른 키 머리글은 함께 된다)', () => {
    assert.throws(
      () => spec({ type: 'oauth', headers: [{ name: 'Authorization', prefix: 'Bearer' }] }),
      /서버가 채워요/,
    );
    assert.equal(spec({ type: 'oauth', headers: [{ name: 'x-api-key' }] }).headers.length, 1);
  });

  test('같은 로그인 서버: 찾게 둔 정의서는 기본 주소의 출처까지 같아야 한다', () => {
    const a = spec({ type: 'oauth' }).oauth as ApiOAuth;
    const b = spec({ type: 'oauth', issuer: 'https://login.example.com' }).oauth as ApiOAuth;
    assert.equal(a.sameServer(spec({ type: 'oauth' }).oauth, true), true);
    assert.equal(a.sameServer(spec({ type: 'oauth' }).oauth, false), false);
    assert.equal(b.sameServer(a, true), false);
    assert.equal(b.sameServer(null, true), false);
  });
});
