import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { OAuthClient } from './oauth-client.policy';
import type { OAuthServer } from './oauth-metadata.policy';

// 미리 등록한 OAuth 클라이언트 (2026-11-29): 토큰 주소의 클라이언트 인증 고르기와 보낼 모양. DB 없이 돈다.

const server = (methods: string[] | null): OAuthServer => ({
  issuer: 'https://login.example.com',
  authorization_endpoint: 'https://login.example.com/authorize',
  token_endpoint: 'https://login.example.com/token',
  registration_endpoint: null,
  scope: null,
  client_id: null,
  redirect_uri: null,
  auth_methods: methods,
  token_auth: null,
});

describe('OAuthClient', () => {
  test('비밀값이 있으면 basic → post, 없으면 none. 모르면 RFC 8414의 기본(basic)', () => {
    assert.equal(OAuthClient.method(null, true), OAuthClient.BASIC);
    assert.equal(OAuthClient.method(['client_secret_post'], true), OAuthClient.POST);
    assert.equal(OAuthClient.method(['none', 'client_secret_basic'], true), OAuthClient.BASIC);
    assert.equal(OAuthClient.method(['none'], false), OAuthClient.NONE);
    assert.equal(OAuthClient.method(null, false), OAuthClient.NONE);
    assert.throws(() => OAuthClient.method(['client_secret_basic'], false), /client_secret이/);
    assert.throws(() => OAuthClient.method(['private_key_jwt'], true), /지원하지 않아요/);
  });

  test('apply는 client_id · 돌아올 주소 · 인증을 얹는다', () => {
    const s = OAuthClient.apply(server(['client_secret_post']), 'cid', true, 'https://b/cb');
    assert.deepEqual(
      [s.client_id, s.redirect_uri, s.token_auth],
      ['cid', 'https://b/cb', 'client_secret_post'],
    );
  });

  test('basic은 머리글(폼 인코딩) · 본문에 client_id 없음, post는 본문에 비밀값, none은 그대로', () => {
    const form = new URLSearchParams({ grant_type: 'refresh_token', client_id: 'c d' });
    const basic = OAuthClient.request(
      { ...server(null), client_id: 'c d', token_auth: OAuthClient.BASIC },
      form,
      's:e',
    );
    assert.equal(
      basic.headers.authorization,
      `Basic ${Buffer.from('c+d:s%3Ae').toString('base64')}`,
    );
    assert.equal(basic.form.get('client_id'), null);
    assert.equal(form.get('client_id'), 'c d', '받은 폼은 바꾸지 않는다');
    const post = OAuthClient.request(
      { ...server(null), client_id: 'c', token_auth: OAuthClient.POST },
      form,
      'sec',
    );
    assert.deepEqual([post.form.get('client_secret'), post.headers], ['sec', {}]);
    const none = OAuthClient.request(
      { ...server(null), client_id: 'c', token_auth: 'none' },
      form,
      null,
    );
    assert.equal(none.form, form);
    assert.throws(
      () =>
        OAuthClient.request(
          { ...server(null), client_id: 'c', token_auth: OAuthClient.POST },
          form,
          null,
        ),
      /client_secret이 없어요/,
    );
  });

  test('넣는 값의 모양', () => {
    assert.equal(OAuthClient.idOf('  abc.apps  '), 'abc.apps');
    assert.throws(() => OAuthClient.idOf('a b'), /빈칸 없는/);
    assert.throws(() => OAuthClient.secretOf(''), /빈칸 없는/);
  });
});
